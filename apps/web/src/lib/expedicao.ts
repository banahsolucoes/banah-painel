import { mlGet } from "@banah/connector-ml";
import { contarEnviosShopee, obterTokenShopee } from "@banah/connector-shopee";
import { contasCanal, db } from "@banah/db";
import { and, eq } from "drizzle-orm";
import { chaveTokens, shopeeApp, shopeeConfigurada } from "./config";
import { contaMl } from "./ml";

const TZ = "America/Sao_Paulo";
/** Pedidos de até 7 dias atrás cobrem todo envio com despacho para hoje. */
const DIAS_ML = 7;
const PARALELO = 8;

export type NumerosExpedicao = {
  ml: { flex: number; agencia: number; atrasados: number } | null;
  shopee: { porCanal: Record<string, number>; full: number } | null;
  erros: string[];
};

/** "2026-12-08" no horário de Brasília. */
export function diaBrasilia(d = new Date()): string {
  return d.toLocaleDateString("en-CA", { timeZone: TZ });
}

async function emLotes<T>(itens: T[], fn: (item: T) => Promise<void>) {
  for (let i = 0; i < itens.length; i += PARALELO) {
    await Promise.all(itens.slice(i, i + PARALELO).map(fn));
  }
}

/**
 * Mercado Livre: envios "pronto para enviar" de Agência e Flex com despacho HOJE —
 * o mesmo número do painel "Envios de hoje" do ML. Full fica de fora.
 * Envios com prazo vencido não entram na mensagem (o ML também não os mostra em "hoje").
 */
export async function contarEnviosMl(token: string, sellerId: string) {
  const hoje = diaBrasilia();
  const desde = `${diaBrasilia(new Date(Date.now() - DIAS_ML * 864e5))}T00:00:00.000-03:00`;

  const envios = new Set<number>();
  for (let offset = 0; offset < 2000; offset += 50) {
    const p = await mlGet<{
      results: { shipping?: { id?: number } }[];
      paging: { total: number };
    }>(token, "/orders/search", {
      seller: sellerId,
      "order.status": "paid",
      "order.date_created.from": desde,
      sort: "date_desc",
      limit: 50,
      offset,
    });
    for (const o of p.results) if (o.shipping?.id) envios.add(o.shipping.id);
    if (p.results.length === 0 || offset + 50 >= p.paging.total) break;
  }

  const r = { flex: 0, agencia: 0, atrasados: 0 };
  await emLotes([...envios], async (id) => {
    const s = await mlGet<{ status: string; logistic_type?: string }>(token, `/shipments/${id}`);
    if (s.status !== "ready_to_ship") return;
    const tipo = s.logistic_type;
    if (tipo !== "self_service" && tipo !== "xd_drop_off") return;
    const sla = await mlGet<{ expected_date?: string }>(token, `/shipments/${id}/sla`).catch(
      () => ({}) as { expected_date?: string },
    );
    const prazo = (sla.expected_date ?? "").slice(0, 10);
    if (!prazo) return;
    if (prazo < hoje) r.atrasados++;
    else if (prazo === hoje) {
      if (tipo === "self_service") r.flex++;
      else r.agencia++;
    }
  });
  return r;
}

export async function numerosExpedicao(clienteId: string): Promise<NumerosExpedicao> {
  const erros: string[] = [];

  let ml: NumerosExpedicao["ml"] = null;
  try {
    const c = await contaMl(clienteId);
    if (c) ml = await contarEnviosMl(c.token, c.conta.sellerId);
  } catch (e) {
    erros.push(`Mercado Livre: ${e instanceof Error ? e.message : String(e)}`);
  }

  let shopee: NumerosExpedicao["shopee"] = null;
  if (shopeeConfigurada()) {
    try {
      const conta = await db().query.contasCanal.findFirst({
        where: and(eq(contasCanal.clienteId, clienteId), eq(contasCanal.canal, "SHOPEE")),
      });
      if (conta) {
        const app = shopeeApp();
        const t = await obterTokenShopee(db(), conta.id, app, chaveTokens());
        shopee = await contarEnviosShopee(app, t.token, t.shopId);
      }
    } catch (e) {
      erros.push(`Shopee: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return { ml, shopee, erros };
}
