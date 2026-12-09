import Image from "next/image";
import { notFound, redirect } from "next/navigation";
import type { CSSProperties, ReactNode } from "react";
import { Navegacao } from "@/app/clientes/[id]/navegacao";
import { carregarDashboard } from "@/lib/dashboard";
import { sessaoAtual } from "@/lib/sessao";
import { curto } from "@/lib/texto";
import { AtualizacaoAutomatica } from "./atualizacao-automatica";
import { BarrasPorDia, Rosca } from "./graficos";
import { MensagemDoDia } from "./mensagem-do-dia";

export const dynamic = "force-dynamic";
// O botão da mensagem do dia consulta envio por envio no ML.
export const maxDuration = 120;

/** "R$ 1.688" → "R$1.688" (o Intl põe um espaço fixo depois do R$). */
const semEspacoReal = (t: string) => t.replace(/R\$\s/u, "R$");

const COR_ML = "#f2c230";
const COR_SHOPEE = "#ee4d2d";

/** Modalidades mostradas na seção "Vendas por modalidade". */
const MODALIDADES = [
  { nome: "ML Full", canal: "MELI", logisticas: ["fulfillment"], cor: "#f2c230" },
  { nome: "ML Agência", canal: "MELI", logisticas: ["xd_drop_off"], cor: "#d9ac22" },
  { nome: "ML Flex", canal: "MELI", logisticas: ["self_service"], cor: "#45b8c4" },
  { nome: "Shopee Full", canal: "SHOPEE", logisticas: ["shopee_full"], cor: "#ee4d2d" },
  { nome: "Shopee Envio próprio", canal: "SHOPEE", logisticas: ["shopee_normal"], cor: "#f58b6f" },
] as const;

const reais = (c: number | null) =>
  c === null
    ? "—"
    : semEspacoReal((c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const reaisInteiro = (c: number) =>
  semEspacoReal(
    (c / 100).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
      maximumFractionDigits: 0,
    }),
  );
const pct = (v: number | null) =>
  v === null ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const dataBr = (d: string) => d.split("-").reverse().join("/");

function variacao(agora: number, antes: number) {
  if (antes === 0) return null;
  return ((agora - antes) / antes) * 100;
}

/** Cartão grande colorido: valor, período anterior, variação e seta. */
function Bloco({
  titulo,
  cor,
  textoEscuro = false,
  valorCentavos,
  pedidos,
  antesCentavos,
  rotuloAntes,
  vazio,
  canceladoCentavos,
  aoVivo = false,
}: {
  titulo: string;
  cor: string;
  textoEscuro?: boolean;
  valorCentavos: number;
  pedidos: number;
  antesCentavos: number;
  rotuloAntes: string;
  vazio?: string;
  /** Valor pago e cancelado depois: mostrado só como % do valor do bloco. */
  canceladoCentavos?: number;
  /** Bloco de hoje: versão vazada (borda e valor na cor da plataforma) com selo "ao vivo". */
  aoVivo?: boolean;
}) {
  const v = variacao(valorCentavos, antesCentavos);
  const classe = aoVivo ? "bloco ao-vivo" : `bloco ${textoEscuro ? "escuro" : ""}`;
  const estilo = aoVivo ? ({ "--cor-bloco": cor } as CSSProperties) : { background: cor };
  return (
    <div className={classe} style={estilo}>
      <div className="bloco-titulo">
        {titulo}
        {aoVivo && <span className="selo-ao-vivo">ao vivo</span>}
      </div>
      {vazio ? (
        <div className="bloco-vazio">{vazio}</div>
      ) : (
        <>
          <div className="bloco-valor">{reaisInteiro(valorCentavos)}</div>
          <div className="bloco-pedidos">
            {pedidos} {pedidos === 1 ? "pedido" : "pedidos"}
            {canceladoCentavos !== undefined && valorCentavos > 0 && (
              <> · {pct((canceladoCentavos / valorCentavos) * 100)} cancelados</>
            )}
          </div>
          <div className="bloco-rodape">
            <div>
              <span>{rotuloAntes}</span>
              <strong>{reaisInteiro(antesCentavos)}</strong>
            </div>
            <div>
              <span>Variação</span>
              <strong>{v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`}</strong>
            </div>
            <div>
              <span>Tendência</span>
              <strong className="seta">{v === null ? "—" : v >= 0 ? "▲" : "▼"}</strong>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Grupo de uma plataforma: logo, nome, participação no mês e os blocos Mês e Hoje. */
function Plataforma({
  nome,
  logo,
  cor,
  participacao,
  children,
}: {
  nome: string;
  logo: string;
  cor: string;
  participacao: number | null;
  children: ReactNode;
}) {
  return (
    <div className="plataforma" style={{ "--cor-plataforma": cor } as CSSProperties}>
      <header className="plataforma-topo">
        <Image src={logo} alt="" className="plataforma-logo" width={40} height={40} />
        <span className="plataforma-nome">{nome}</span>
        {participacao !== null && (
          <span className="plataforma-parte">
            {participacao.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}% do mês
          </span>
        )}
      </header>
      <div className="plataforma-blocos">{children}</div>
    </div>
  );
}

function Indicador({
  rotulo,
  valor,
  detalhe,
}: {
  rotulo: string;
  valor: string;
  detalhe?: string;
}) {
  return (
    <div className="kpi">
      <span className="kpi-rotulo">{rotulo}</span>
      <span className="kpi-valor">{valor}</span>
      {detalhe && <span className="kpi-detalhe">{detalhe}</span>}
    </div>
  );
}

export default async function Vendas({ params }: { params: Promise<{ id: string }> }) {
  const sessao = await sessaoAtual();
  if (!sessao) redirect("/login");
  const { id } = await params;
  if (sessao.papel !== "admin" && sessao.clienteId !== id) notFound();

  const d = await carregarDashboard(id);
  const admin = sessao.papel === "admin";

  const shopeeVazio = d.shopeeConectada ? "Coleta de vendas em breve" : "Shopee não conectada";
  const mesTexto = d.temMes ? `01 a ${dataBr(d.ontem).slice(0, 5)}` : "começa amanhã";

  // Total do mês (ML + Shopee) até ontem e previsão linear para o mês inteiro.
  const totalMes = d.mes.MELI.fatCentavos + d.mes.SHOPEE.fatCentavos;
  const pedidosMes = d.mes.MELI.pedidos + d.mes.SHOPEE.pedidos;
  const canceladoMes = d.mes.MELI.canceladoCentavos + d.mes.SHOPEE.canceladoCentavos;
  const totalMesAnteriorTrecho = d.mesAnterior.MELI.fatCentavos + d.mesAnterior.SHOPEE.fatCentavos;
  const totalMesPassado = d.mesPassado.MELI.fatCentavos + d.mesPassado.SHOPEE.fatCentavos;
  const diasDecorridos = d.temMes ? Number(d.ontem.slice(8, 10)) : 0;
  const [anoAtual, mesAtual] = d.hoje.split("-").map(Number) as [number, number];
  const diasNoMes = new Date(Date.UTC(anoAtual, mesAtual, 0)).getUTCDate();
  const previsao = diasDecorridos > 0 ? Math.round((totalMes / diasDecorridos) * diasNoMes) : null;
  const varTrecho = variacao(totalMes, totalMesAnteriorTrecho);
  const varPrevisao = previsao === null ? null : variacao(previsao, totalMesPassado);

  const top6 = d.topSkus.slice(0, 6);
  const outros = d.topSkus.slice(6).reduce((s, t) => s + t.unidades, 0);
  const unidadesMes = d.topSkus.reduce((s, t) => s + t.unidades, 0);
  const fatias = [
    ...top6.map((t) => ({
      rotulo: curto(t.titulo || t.sku, 48),
      sub: t.titulo ? `SKU ${t.sku}` : undefined,
      valor: t.unidades,
      detalhe: `${t.unidades} un.`,
    })),
    ...(outros > 0 ? [{ rotulo: "Outros SKUs", valor: outros, detalhe: `${outros} un.` }] : []),
  ];

  const totalMod = d.modalidades.reduce((t, x) => t + x.fat, 0);
  const conhecidas = new Set(
    MODALIDADES.flatMap((m) => m.logisticas.map((l) => `${m.canal}|${l}`)),
  );
  const semModalidade = d.modalidades
    .filter((x) => x.logistica === null)
    .reduce((t, x) => t + x.pedidos, 0);
  const outrasModalidades = d.modalidades
    .filter((x) => x.logistica !== null && !conhecidas.has(`${x.canal}|${x.logistica}`))
    .reduce((t, x) => t + x.pedidos, 0);

  return (
    <main className="painel-visual">
      <Navegacao
        clienteId={id}
        nome={d.nomeCliente}
        atual="vendas"
        admin={sessao.papel === "admin"}
      />

      <div className="linha" style={{ alignItems: "center" }}>
        <div>
          <h1 style={{ margin: 0 }}>Vendas</h1>
          <p className="suave pequeno" style={{ margin: 0 }}>
            Hoje {dataBr(d.hoje)}, até as {d.horaAgora} · mês até ontem (D-1)
            {admin && (
              <>
                {" · "}
                <a href={`/clientes/${id}/vendas/detalhe`}>ver detalhado</a>
                {" · "}
                <a href={`/clientes/${id}/vendas/conferencia`}>conferência</a>
              </>
            )}
          </p>
        </div>
        <div className="linha">
          <AtualizacaoAutomatica />
          {admin && <MensagemDoDia clienteId={id} />}
        </div>
      </div>

      {d.falhas.length > 0 && (
        <div className="aviso" style={{ borderLeftColor: "var(--alerta)" }}>
          Não carregou agora: {d.falhas.join(", ")}. Recarregue em alguns minutos.
        </div>
      )}

      <section className="resumo-mes">
        <div>
          <span className="resumo-rotulo">
            Total vendido no mês · pedidos pagos ML + Shopee ({mesTexto})
          </span>
          <span className="resumo-valor">{reaisInteiro(totalMes)}</span>
          <span className="resumo-extra">
            {diasDecorridos > 0
              ? `Média diária ${reaisInteiro(Math.round(totalMes / diasDecorridos))}`
              : "Média diária —"}
            {pedidosMes > 0 && ` · TM ${reaisInteiro(Math.round(totalMes / pedidosMes))}`}
            {totalMes > 0 && ` · Cancelados ${pct((canceladoMes / totalMes) * 100)}`}
          </span>
          <span className="resumo-detalhe">
            {varTrecho === null
              ? "sem base no mês anterior"
              : `${varTrecho >= 0 ? "▲" : "▼"} ${varTrecho > 0 ? "+" : ""}${varTrecho.toFixed(1)}% contra o mesmo trecho do mês anterior`}
          </span>
        </div>
        <div>
          <span className="resumo-rotulo">Previsão para o mês</span>
          <span className="resumo-valor">{previsao === null ? "—" : reaisInteiro(previsao)}</span>
          <span className="resumo-detalhe">
            {previsao === null
              ? "aparece a partir do dia 2"
              : `ritmo de ${reaisInteiro(Math.round(totalMes / diasDecorridos))}/dia × ${diasNoMes} dias`}
          </span>
        </div>
        <div>
          <span className="resumo-rotulo">Mês passado (fechado)</span>
          <span className="resumo-valor">{reaisInteiro(totalMesPassado)}</span>
          <span className="resumo-detalhe">
            {varPrevisao === null
              ? "—"
              : `previsão ${varPrevisao >= 0 ? "▲" : "▼"} ${varPrevisao > 0 ? "+" : ""}${varPrevisao.toFixed(1)}% contra o mês passado`}
          </span>
        </div>
      </section>

      <section className="plataformas">
        <Plataforma
          nome="Mercado Livre"
          logo="/logo-mercado-livre.png"
          cor={COR_ML}
          participacao={totalMes > 0 ? (d.mes.MELI.fatCentavos / totalMes) * 100 : null}
        >
          <Bloco
            titulo={`Mês (${mesTexto})`}
            cor={COR_ML}
            textoEscuro
            valorCentavos={d.mes.MELI.fatCentavos}
            canceladoCentavos={d.mes.MELI.canceladoCentavos}
            pedidos={d.mes.MELI.pedidos}
            antesCentavos={d.mesAnterior.MELI.fatCentavos}
            rotuloAntes="Mês anterior"
          />
          <Bloco
            titulo="Hoje"
            cor={COR_ML}
            aoVivo
            valorCentavos={d.dia.MELI.fatCentavos}
            pedidos={d.dia.MELI.pedidos}
            antesCentavos={d.diaAnterior.MELI.fatCentavos}
            rotuloAntes="Ontem até esta hora"
          />
        </Plataforma>
        <Plataforma
          nome="Shopee"
          logo="/logo-shopee.png"
          cor={COR_SHOPEE}
          participacao={totalMes > 0 ? (d.mes.SHOPEE.fatCentavos / totalMes) * 100 : null}
        >
          <Bloco
            titulo={`Mês (${mesTexto})`}
            cor={COR_SHOPEE}
            valorCentavos={d.mes.SHOPEE.fatCentavos}
            canceladoCentavos={d.mes.SHOPEE.canceladoCentavos}
            pedidos={d.mes.SHOPEE.pedidos}
            antesCentavos={d.mesAnterior.SHOPEE.fatCentavos}
            rotuloAntes="Mês anterior"
            vazio={
              d.mes.SHOPEE.pedidos + d.mesAnterior.SHOPEE.pedidos === 0 ? shopeeVazio : undefined
            }
          />
          <Bloco
            titulo="Hoje"
            cor={COR_SHOPEE}
            aoVivo
            valorCentavos={d.dia.SHOPEE.fatCentavos}
            pedidos={d.dia.SHOPEE.pedidos}
            antesCentavos={d.diaAnterior.SHOPEE.fatCentavos}
            rotuloAntes="Ontem até esta hora"
            vazio={
              d.dia.SHOPEE.pedidos + d.diaAnterior.SHOPEE.pedidos === 0 ? shopeeVazio : undefined
            }
          />
        </Plataforma>
      </section>

      <section className="grade-2">
        <div className="painel tom-sku">
          <h2>6 SKUs mais vendidos no mês</h2>
          {fatias.length === 0 ? (
            <p className="suave">Nenhuma venda no mês ainda.</p>
          ) : (
            <Rosca fatias={fatias} centro={String(unidadesMes)} rotuloCentro="unidades" />
          )}
        </div>
        <div className="painel tom-dia">
          <h2>Vendas por dia · últimos 10 dias</h2>
          <BarrasPorDia
            dias={d.serie.map((s) => s.dia)}
            series={[
              { nome: "Mercado Livre", cor: COR_ML, valores: d.serie.map((s) => s.MELI) },
              { nome: "Shopee", cor: COR_SHOPEE, valores: d.serie.map((s) => s.SHOPEE) },
            ]}
          />
        </div>
      </section>

      <section className="painel tom-modalidade" style={{ marginBottom: 14 }}>
        <h2>Vendas por modalidade · mês ({mesTexto})</h2>
        <div className="modalidades">
          {MODALIDADES.map((m) => {
            const linhas = d.modalidades.filter(
              (x) =>
                x.canal === m.canal &&
                (m.logisticas as readonly string[]).includes(x.logistica ?? ""),
            );
            const pedidos = linhas.reduce((t, x) => t + x.pedidos, 0);
            const fat = linhas.reduce((t, x) => t + x.fat, 0);
            const parte = totalMod > 0 ? (fat / totalMod) * 100 : 0;
            return (
              <div key={m.nome} className="modalidade" style={{ borderTopColor: m.cor }}>
                <span className="modalidade-nome">
                  <span className="bolinha" style={{ background: m.cor }} /> {m.nome}
                </span>
                <span className="modalidade-valor">{reaisInteiro(fat)}</span>
                <span className="modalidade-pedidos">
                  {pedidos} {pedidos === 1 ? "pedido" : "pedidos"}
                </span>
                <div className="modalidade-barra">
                  <div style={{ width: `${parte}%`, background: m.cor }} />
                </div>
                <span className="modalidade-pct">{pct(parte)} do faturamento</span>
              </div>
            );
          })}
        </div>
        {(semModalidade > 0 || outrasModalidades > 0) && (
          <p className="suave pequeno">
            {semModalidade > 0 && `${semModalidade} pedido(s) ainda sendo classificados. `}
            {outrasModalidades > 0 &&
              `${outrasModalidades} pedido(s) em outras modalidades (Coleta, Correios, sem envio) entram no total.`}
          </p>
        )}
      </section>

      <section className="painel tom-ads-fundo">
        <h2>Ads · Mercado Livre</h2>
        <div className="kpis">
          <Indicador
            rotulo="Investido ontem"
            valor={reais(d.adsOntem.custoCentavos)}
            detalhe={`receita ${reais(d.adsOntem.receitaCentavos)}`}
          />
          <Indicador
            rotulo="Investido no mês"
            valor={reais(d.adsMes.custoCentavos)}
            detalhe={`receita ${reais(d.adsMes.receitaCentavos)}`}
          />
          <Indicador
            rotulo="CPC"
            valor={reais(d.adsMes.cpcCentavos)}
            detalhe={`ontem ${reais(d.adsOntem.cpcCentavos)}`}
          />
          <Indicador
            rotulo="ROAS"
            valor={d.adsMes.roas === null ? "—" : `${d.adsMes.roas.toFixed(1)}x`}
            detalhe={`ontem ${d.adsOntem.roas === null ? "—" : `${d.adsOntem.roas.toFixed(1)}x`} · mês anterior ${
              d.adsMesAnterior.roas === null ? "—" : `${d.adsMesAnterior.roas.toFixed(1)}x`
            }`}
          />
          <Indicador
            rotulo="ACOS"
            valor={pct(d.adsMes.acosPct)}
            detalhe={`ontem ${pct(d.adsOntem.acosPct)} · mês anterior ${pct(d.adsMesAnterior.acosPct)}`}
          />
        </div>
        <p className="suave pequeno">
          O Mercado Livre consolida os Ads por volta das 10h do dia seguinte: por isso os
          indicadores usam ontem e o mês até ontem.
        </p>
      </section>
    </main>
  );
}
