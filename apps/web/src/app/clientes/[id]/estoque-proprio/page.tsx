import { acoes, anuncios, clientes, db } from "@banah/db";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { BotaoEnviar } from "@/app/botao-enviar";
import { Navegacao } from "@/app/clientes/[id]/navegacao";
import { sessaoAtual } from "@/lib/sessao";
import { curto } from "@/lib/texto";
import { salvarEstoque } from "./actions";

export const dynamic = "force-dynamic";

/** Situação do anúncio no ML. Fechado (closed) não aparece na tela. */
const SITUACAO: Record<string, { rotulo: string; classe: string }> = {
  active: { rotulo: "Ativo", classe: "ok" },
  paused: { rotulo: "Inativo", classe: "neutro" },
  under_review: { rotulo: "Em revisão", classe: "alerta" },
  inactive: { rotulo: "Inativo", classe: "neutro" },
};

const n0 = (v: number | null | undefined) =>
  v === null || v === undefined ? "—" : v.toLocaleString("pt-BR");

export default async function EstoqueProprio({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ msg?: string; q?: string }>;
}) {
  const sessao = await sessaoAtual();
  if (!sessao) redirect("/login");
  if (sessao.papel !== "admin") notFound();
  const { id } = await params;
  const { msg, q } = await searchParams;

  const cliente = await db().query.clientes.findFirst({ where: eq(clientes.id, id) });
  if (!cliente) notFound();

  const busca = (q ?? "").trim().toLowerCase();
  const lista = (
    await db()
      .select()
      .from(anuncios)
      .where(and(eq(anuncios.clienteId, id), ne(anuncios.status, "closed")))
  )
    .filter(
      (a) =>
        !busca ||
        a.titulo.toLowerCase().includes(busca) ||
        a.itemId.toLowerCase().includes(busca) ||
        (a.sku ?? "").toLowerCase().includes(busca),
    )
    .sort((x, y) => (x.sku ?? "~").localeCompare(y.sku ?? "~") || x.titulo.localeCompare(y.titulo));

  // Última foto de estoque de cada anúncio, por local.
  const fotos = (await db().execute(sql`
    with ult as (
      select item_id, max(dia) as dia from estoque_diario
      where cliente_id = ${id} group by item_id
    )
    select e.item_id, e.local, e.disponivel
    from estoque_diario e join ult on ult.item_id = e.item_id and ult.dia = e.dia
    where e.cliente_id = ${id}
  `)) as unknown as { item_id: string; local: string; disponivel: number }[];
  const estoque = new Map<string, { full: number | null; proprio: number | null }>();
  for (const f of fotos) {
    const e = estoque.get(f.item_id) ?? { full: null, proprio: null };
    if (f.local === "FULL_ML") e.full = f.disponivel;
    if (f.local === "PROPRIO") e.proprio = f.disponivel;
    estoque.set(f.item_id, e);
  }

  const historico = await db()
    .select()
    .from(acoes)
    .where(and(eq(acoes.clienteId, id), eq(acoes.tipo, "ml.estoque")))
    .orderBy(desc(acoes.criadoEm))
    .limit(20);

  return (
    <main style={{ maxWidth: 1100 }}>
      <Navegacao clienteId={id} nome={cliente.nome} atual="estoque-proprio" />
      <h1>Ajustar estoque</h1>
      <p className="suave">
        Aqui se altera o <strong>estoque próprio</strong> (o depósito de vocês) de cada anúncio no
        Mercado Livre. O <strong>estoque Full</strong> é do ML e não muda. Com estoque próprio
        zerado, o anúncio continua ativo enquanto tiver Full; sem Full, ele pausa e volta sozinho
        quando entrar estoque. Anúncios do mesmo produto dividem o mesmo estoque: mudar um muda
        todos.
      </p>

      {msg && <div className="aviso">{msg}</div>}

      <form className="linha" style={{ justifyContent: "flex-start", margin: "12px 0" }}>
        <input name="q" defaultValue={q ?? ""} placeholder="Buscar por título, SKU ou MLB" />
        <button type="submit" className="botao secundario">
          Buscar
        </button>
        {busca && <a href="?">✕ Limpar</a>}
      </form>

      <div className="tabela-rolagem">
        <table className="tabela">
          <thead>
            <tr>
              <th>Produto (SKU)</th>
              <th>Situação</th>
              <th>Envio</th>
              <th className="num">Estoque Full</th>
              <th className="num">Estoque próprio</th>
              <th>Novo estoque próprio</th>
            </tr>
          </thead>
          <tbody>
            {lista.length === 0 && (
              <tr>
                <td colSpan={6} className="suave">
                  Nenhum anúncio encontrado.
                </td>
              </tr>
            )}
            {lista.map((a) => {
              const e = estoque.get(a.itemId);
              return (
                <tr key={a.itemId}>
                  <td>
                    <div className="titulo-anuncio" title={a.titulo}>
                      {a.permalink ? (
                        <a href={a.permalink} target="_blank" rel="noreferrer">
                          {curto(a.titulo)}
                        </a>
                      ) : (
                        curto(a.titulo)
                      )}
                    </div>
                    <div className="suave pequeno">
                      {a.sku ? `SKU ${a.sku} · ` : ""}
                      {a.itemId}
                    </div>
                  </td>
                  <td>
                    <span className={`selo ${(SITUACAO[a.status] ?? { classe: "neutro" }).classe}`}>
                      {(SITUACAO[a.status] ?? { rotulo: a.status }).rotulo}
                    </span>
                  </td>
                  <td>{a.logistica === "fulfillment" ? "Full" : "Próprio"}</td>
                  <td className="num">{n0(e?.full)}</td>
                  <td className="num forte">{n0(e?.proprio ?? 0)}</td>
                  <td>
                    <form action={salvarEstoque} className="form-preco">
                      <input type="hidden" name="clienteId" value={id} />
                      <input type="hidden" name="itemId" value={a.itemId} />
                      <input
                        name="quantidade"
                        inputMode="numeric"
                        required
                        defaultValue={String(e?.proprio ?? 0)}
                        aria-label={`Novo estoque próprio de ${a.itemId}`}
                      />
                      <BotaoEnviar enviando="…">Aplicar</BotaoEnviar>
                    </form>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h2>Últimas alterações</h2>
      {historico.length === 0 ? (
        <p className="suave">Nenhuma alteração de estoque feita pelo painel ainda.</p>
      ) : (
        <div className="tabela-rolagem">
          <table className="tabela">
            <thead>
              <tr>
                <th>Anúncio</th>
                <th className="num">De</th>
                <th className="num">Para</th>
                <th>Quem</th>
                <th>Quando</th>
                <th>Resultado</th>
              </tr>
            </thead>
            <tbody>
              {historico.map((h) => {
                const dados = h.dados as {
                  de?: number;
                  para?: number;
                  titulo?: string;
                  erro?: string;
                };
                return (
                  <tr key={h.id}>
                    <td>
                      <div className="titulo-anuncio">{curto(dados.titulo ?? h.alvo ?? "")}</div>
                      <div className="suave pequeno">{h.alvo}</div>
                    </td>
                    <td className="num">{n0(dados.de)}</td>
                    <td className="num">{n0(dados.para)}</td>
                    <td>{h.autor}</td>
                    <td>{h.criadoEm.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</td>
                    <td>
                      {h.status === "ok" ? (
                        <span className="selo ok">aplicado</span>
                      ) : (
                        <span className="selo erro" title={dados.erro}>
                          recusado
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
