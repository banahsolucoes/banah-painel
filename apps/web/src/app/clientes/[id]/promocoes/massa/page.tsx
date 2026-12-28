import { calcularRecebimento, nomeTipoAnuncio } from "@banah/core";
import { anuncios, clientes, contasCanal, db, produtosCusto } from "@banah/db";
import { diaLocal, somarDias } from "@banah/shared";
import { and, eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { Navegacao } from "@/app/clientes/[id]/navegacao";
import { sessaoAtual } from "@/lib/sessao";
import { impostoDoCliente } from "@/lib/vendas";
import { type Linha, TabelaMassa } from "./tabela";

export const dynamic = "force-dynamic";
// Vale também para as ações desta tela, que esperam o ML responder linha por linha.
export const maxDuration = 60;

export default async function PromocoesEmMassa({ params }: { params: Promise<{ id: string }> }) {
  const sessao = await sessaoAtual();
  if (!sessao) redirect("/login");
  if (sessao.papel !== "admin") notFound();
  const { id } = await params;
  const cliente = await db().query.clientes.findFirst({ where: eq(clientes.id, id) });
  if (!cliente) notFound();
  const conta = await db().query.contasCanal.findFirst({
    where: and(eq(contasCanal.clienteId, id), eq(contasCanal.canal, "MELI")),
  });

  const lista = conta
    ? await db()
        .select()
        .from(anuncios)
        .where(and(eq(anuncios.contaId, conta.id), eq(anuncios.status, "active")))
    : [];
  const custos = new Map(
    (await db().select().from(produtosCusto).where(eq(produtosCusto.clienteId, id))).map((c) => [
      c.sku,
      c.custoCentavos,
    ]),
  );
  const impostoPct = impostoDoCliente(cliente.config);
  const linhas: Linha[] = lista
    .sort(
      (x, y) =>
        (x.sku ?? "~").localeCompare(y.sku ?? "~", "pt-BR", { numeric: true }) ||
        x.titulo.localeCompare(y.titulo),
    )
    .map((a) => ({
      itemId: a.itemId,
      sku: a.sku,
      titulo: a.titulo,
      permalink: a.permalink,
      tipo: nomeTipoAnuncio(a.tipoAnuncio),
      cheioCentavos: a.precoCheioCentavos ?? a.precoCentavos,
      precoCentavos: a.precoCentavos,
      ...calcularRecebimento({
        precoVendaCentavos: a.precoCentavos,
        tarifaCentavos: a.tarifaCentavos,
        freteCentavos: a.freteGratis === false ? 0 : a.freteCustoCentavos,
        custoCentavos: a.sku ? (custos.get(a.sku) ?? null) : null,
        impostoPct,
      }),
    }));
  const hoje = diaLocal();

  return (
    <main style={{ maxWidth: 1600 }}>
      <Navegacao clienteId={id} nome={cliente.nome} atual="promocoes" />
      <p>
        <a href={`/clientes/${id}/promocoes`}>← Central de promoções</a>
      </p>
      <h1>Promoções em massa</h1>
      <p className="suave">
        Digite o desconto em % ou em R$, ou direto o valor final: os outros campos se calculam. Nada
        vai para o Mercado Livre antes de você clicar em enviar.
      </p>
      {!conta ? (
        <div className="aviso">Conta do Mercado Livre não conectada.</div>
      ) : (
        <TabelaMassa clienteId={id} linhas={linhas} hoje={hoje} fimPadrao={somarDias(hoje, 13)} />
      )}
    </main>
  );
}
