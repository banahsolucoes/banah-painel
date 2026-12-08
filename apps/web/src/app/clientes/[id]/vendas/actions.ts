"use server";

import { clientes, db } from "@banah/db";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { numerosExpedicao } from "@/lib/expedicao";
import { montarMensagem } from "@/lib/mensagem-expedicao";
import { exigirAdmin, sessaoAtual } from "@/lib/sessao";

export async function salvarImposto(form: FormData) {
  await exigirAdmin();
  const clienteId = String(form.get("clienteId") ?? "");
  const destino = `/clientes/${clienteId}/vendas/detalhe`;
  const cliente = await db().query.clientes.findFirst({ where: eq(clientes.id, clienteId) });
  if (!cliente) redirect("/");

  const texto = String(form.get("aliquotaImpostoPct") ?? "")
    .replace("%", "")
    .replace(",", ".")
    .trim();
  const valor = texto === "" ? null : Number(texto);
  if (valor !== null && (!Number.isFinite(valor) || valor < 0 || valor > 50)) {
    redirect(
      `${destino}?msg=${encodeURIComponent("Alíquota inválida: use um número entre 0 e 50.")}`,
    );
  }

  const config = {
    ...((cliente.config ?? {}) as Record<string, unknown>),
    aliquotaImpostoPct: valor,
  };
  await db()
    .update(clientes)
    .set({ config, atualizadoEm: new Date() })
    .where(eq(clientes.id, clienteId));
  revalidatePath(destino);
  redirect(`${destino}?msg=${encodeURIComponent("Alíquota salva.")}`);
}

/** Mensagem de expedição do dia, calculada na hora nas APIs do ML e da Shopee. */
export async function gerarMensagemDoDia(
  clienteId: string,
): Promise<{ mensagem: string; erros: string[]; geradaEm: string }> {
  const sessao = await sessaoAtual();
  if (!sessao || (sessao.papel !== "admin" && sessao.clienteId !== clienteId)) {
    return { mensagem: "", erros: ["Sem acesso a este cliente."], geradaEm: "" };
  }
  const numeros = await numerosExpedicao(clienteId);
  return {
    mensagem: montarMensagem(numeros),
    erros: numeros.erros,
    geradaEm: new Date().toLocaleTimeString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      hour: "2-digit",
      minute: "2-digit",
    }),
  };
}
