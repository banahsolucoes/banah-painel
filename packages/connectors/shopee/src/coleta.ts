import { coletas, conferencias, type contasCanal, type Db, pedidoItens, pedidos } from "@banah/db";
import { deReais, diaLocal, log } from "@banah/shared";
import { eq, sql } from "drizzle-orm";
import { shGet } from "./api";
import type { ShopeeApp } from "./oauth";

type Conta = typeof contasCanal.$inferSelect;

const excluido = (coluna: string) => sql.raw(`excluded.${coluna}`);

/** A Shopee aceita no máximo 15 dias por consulta de get_order_list. */
export const SHOPEE_JANELA_MAX_DIAS = 15;

type ItemShopee = {
  item_id: number;
  item_name?: string;
  item_sku?: string;
  model_id?: number;
  model_sku?: string;
  model_quantity_purchased: number;
  model_discounted_price: number;
};
type PedidoShopee = {
  order_sn: string;
  order_status: string;
  create_time: number;
  update_time?: number;
  fulfillment_flag?: string;
  pay_time?: number;
  item_list?: ItemShopee[];
};

/**
 * Status da Shopee no vocabulário do painel. "invalid" = nunca pago (fica fora das vendas);
 * "cancelled" = pago e cancelado depois (conta como venda, igual à planilha).
 */
export function statusDoPainel(statusShopee: string, pago = true): string {
  if (statusShopee === "UNPAID") return "invalid";
  if (statusShopee === "CANCELLED" || statusShopee === "IN_CANCEL") {
    // Cancelado sem nunca ter sido pago não é venda (a planilha também ignora).
    return pago ? "cancelled" : "invalid";
  }
  return statusShopee.toLowerCase();
}

/** Valor do pedido = soma dos itens pelo preço com desconto do vendedor (sem frete, como no ML). */
export function totalDoPedido(p: PedidoShopee): number {
  return (p.item_list ?? []).reduce(
    (t, i) => t + deReais(i.model_discounted_price) * i.model_quantity_purchased,
    0,
  );
}

async function listarPedidos(
  app: ShopeeApp,
  token: string,
  shopId: number,
  campo: "create_time" | "update_time",
  de: number,
  ate: number,
) {
  const sns: string[] = [];
  let cursor = "";
  for (let volta = 0; volta < 200; volta++) {
    const params: Record<string, string | number> = {
      time_range_field: campo,
      time_from: de,
      time_to: ate,
      page_size: 100,
    };
    if (cursor) params.cursor = cursor;
    const r = (
      await shGet<{
        response?: { order_list?: { order_sn: string }[]; more?: boolean; next_cursor?: string };
      }>(app, token, shopId, "/api/v2/order/get_order_list", params)
    ).response;
    for (const o of r?.order_list ?? []) sns.push(o.order_sn);
    if (!r?.more) break;
    cursor = r.next_cursor ?? "";
  }
  return [...new Set(sns)];
}

/**
 * Grava os pedidos da Shopee criados ou alterados na janela (máx. 15 dias) nas mesmas
 * tabelas do ML (pedidos e pedido_itens), mesclando por order_sn. Confere lidos × gravados.
 */
export async function coletarPedidosShopee(
  db: Db,
  conta: Conta,
  app: ShopeeApp,
  token: string,
  janela: { campo: "create_time" | "update_time"; de: Date; ate: Date },
  conferencia: { tipo: string; dia: string },
) {
  const [c] = await db
    .insert(coletas)
    .values({ clienteId: conta.clienteId, contaId: conta.id, tipo: "shopee.pedidos" })
    .returning({ id: coletas.id });
  try {
    const shopId = Number(conta.sellerId);
    const sns = await listarPedidos(
      app,
      token,
      shopId,
      janela.campo,
      Math.floor(janela.de.getTime() / 1000),
      Math.floor(janela.ate.getTime() / 1000),
    );

    let gravados = 0;
    for (let i = 0; i < sns.length; i += 50) {
      const r = await shGet<{ response?: { order_list?: PedidoShopee[] } }>(
        app,
        token,
        shopId,
        "/api/v2/order/get_order_detail",
        {
          order_sn_list: sns.slice(i, i + 50).join(","),
          response_optional_fields: "item_list,fulfillment_flag,pay_time",
        },
      );
      const lote = r.response?.order_list ?? [];
      if (lote.length === 0) continue;

      await db
        .insert(pedidos)
        .values(
          lote.map((p) => ({
            clienteId: conta.clienteId,
            contaId: conta.id,
            orderId: p.order_sn,
            status: statusDoPainel(p.order_status, Boolean(p.pay_time)),
            totalCentavos: totalDoPedido(p),
            canalCriadoEm: new Date(p.create_time * 1000),
            canalAtualizadoEm: p.update_time ? new Date(p.update_time * 1000) : null,
            diaVenda: diaLocal(new Date(p.create_time * 1000)),
            logistica: (p.fulfillment_flag ?? "").includes("shopee")
              ? "shopee_full"
              : "shopee_normal",
          })),
        )
        .onConflictDoUpdate({
          target: [pedidos.clienteId, pedidos.orderId],
          set: {
            status: excluido("status"),
            totalCentavos: excluido("total_centavos"),
            canalAtualizadoEm: excluido("canal_atualizado_em"),
            logistica: excluido("logistica"),
            atualizadoEm: sql`now()`,
          },
        });

      const linhas = lote.flatMap((p) =>
        (p.item_list ?? []).map((it) => ({
          clienteId: conta.clienteId,
          orderId: p.order_sn,
          itemId: String(it.item_id),
          variacaoId: it.model_id ? String(it.model_id) : "",
          sku: (it.model_sku || it.item_sku || "").trim() || null,
          titulo: it.item_name ?? null,
          quantidade: it.model_quantity_purchased,
          precoUnitCentavos: deReais(it.model_discounted_price),
        })),
      );
      if (linhas.length > 0) {
        await db
          .insert(pedidoItens)
          .values(linhas)
          .onConflictDoUpdate({
            target: [
              pedidoItens.clienteId,
              pedidoItens.orderId,
              pedidoItens.itemId,
              pedidoItens.variacaoId,
            ],
            set: {
              quantidade: excluido("quantidade"),
              precoUnitCentavos: excluido("preco_unit_centavos"),
              sku: excluido("sku"),
              titulo: excluido("titulo"),
            },
          });
      }
      gravados += lote.length;
    }

    const ok = gravados === sns.length;
    await db
      .update(coletas)
      .set({ fim: new Date(), status: "ok", totalApi: sns.length, gravados })
      .where(eq(coletas.id, c?.id ?? 0));
    await db
      .insert(conferencias)
      .values({
        clienteId: conta.clienteId,
        dia: conferencia.dia,
        tipo: conferencia.tipo,
        esperado: sns.length,
        obtido: gravados,
        ok,
      })
      .onConflictDoUpdate({
        target: [conferencias.clienteId, conferencias.dia, conferencias.tipo],
        set: { esperado: sns.length, obtido: gravados, ok, criadoEm: new Date() },
      });
    if (!ok) log.warn("conferência Shopee com diferença", { lidos: sns.length, gravados });
    return { totalApi: sns.length, gravados };
  } catch (erro) {
    await db
      .update(coletas)
      .set({
        fim: new Date(),
        status: "erro",
        erro: erro instanceof Error ? erro.message : String(erro),
      })
      .where(eq(coletas.id, c?.id ?? 0));
    throw erro;
  }
}
