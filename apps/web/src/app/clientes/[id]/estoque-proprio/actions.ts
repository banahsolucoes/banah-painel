"use server";

import {
  alterarEstoqueAnuncio,
  alterarEstoqueProprio,
  buscarItemEstoque,
  mensagemDoErro,
  obterAccessToken,
  produtosDoItem,
} from "@banah/connector-ml";
import { acoes, anuncios, db, estoqueDiario } from "@banah/db";
import { diaLocal } from "@banah/shared";
import { and, eq, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { chaveTokens, mlApp } from "@/lib/config";
import { exigirAdmin } from "@/lib/sessao";

const voltar = (destino: string, msg: string): never =>
  redirect(`${destino}?msg=${encodeURIComponent(msg)}`);

/**
 * Troca o estoque PRÓPRIO de um anúncio no Mercado Livre. O Full não é alterado.
 * Lê o estoque direto no ML antes (o painel pode estar defasado) e registra tudo em
 * `acoes`, inclusive quando dá erro.
 */
export async function salvarEstoque(form: FormData) {
  const sessao = await exigirAdmin();
  const clienteId = String(form.get("clienteId") ?? "");
  const itemId = String(form.get("itemId") ?? "");
  const destino = `/clientes/${clienteId}/estoque-proprio`;
  const texto = String(form.get("quantidade") ?? "").trim();
  const quantidade = Number(texto);
  if (texto === "" || !Number.isInteger(quantidade) || quantidade < 0 || quantidade > 99999) {
    return voltar(destino, `${itemId}: informe um número inteiro de 0 a 99999.`);
  }

  const anuncio = await db().query.anuncios.findFirst({
    where: and(eq(anuncios.clienteId, clienteId), eq(anuncios.itemId, itemId)),
  });
  if (!anuncio) return voltar(destino, "Anúncio não encontrado.");

  const registro = {
    clienteId,
    agente: "humano",
    tipo: "ml.estoque",
    modoSeco: false,
    alvo: itemId,
    autor: sessao.email,
  };
  const erro = async (motivo: string) => {
    await db()
      .insert(acoes)
      .values({
        ...registro,
        status: "erro",
        dados: { para: quantidade, titulo: anuncio.titulo, erro: motivo },
      });
    return voltar(destino, `${itemId}: o estoque não foi alterado. ${motivo}`);
  };

  let resultado: { de: number; para: number; tipo: string };
  try {
    const token = await obterAccessToken(db(), anuncio.contaId, mlApp(), chaveTokens());
    const item = await buscarItemEstoque(token, itemId);
    const produtos = produtosDoItem({ ...item, title: "", price: 0 });
    if (produtos.length > 1) {
      return erro("Anúncio com variações: cada variação tem estoque próprio. Ajuste pelo ML.");
    }
    if (produtos.length === 1) {
      resultado = await alterarEstoqueProprio(token, produtos[0] as string, quantidade);
    } else {
      if (item.shipping?.logistic_type === "fulfillment") {
        return erro("Anúncio só no Full, sem depósito próprio.");
      }
      await alterarEstoqueAnuncio(token, itemId, quantidade);
      resultado = { de: item.available_quantity ?? 0, para: quantidade, tipo: "anuncio" };
    }
  } catch (e) {
    return erro(mensagemDoErro(e));
  }

  // Atualiza a foto de hoje para a tela já mostrar o número novo.
  await db()
    .insert(estoqueDiario)
    .values({ clienteId, itemId, local: "PROPRIO", dia: diaLocal(), disponivel: quantidade })
    .onConflictDoUpdate({
      target: [
        estoqueDiario.clienteId,
        estoqueDiario.itemId,
        estoqueDiario.local,
        estoqueDiario.dia,
      ],
      set: { disponivel: quantidade, atualizadoEm: sql`now()` },
    });
  await db()
    .insert(acoes)
    .values({
      ...registro,
      status: "ok",
      dados: {
        de: resultado.de,
        para: resultado.para,
        local: resultado.tipo,
        sku: anuncio.sku,
        titulo: anuncio.titulo,
      },
    });

  return voltar(
    destino,
    `${itemId}: estoque próprio alterado de ${resultado.de} para ${resultado.para}. O Full não mudou.` +
      " Outros anúncios do mesmo produto mudam junto no ML e aparecem aqui na próxima coleta.",
  );
}
