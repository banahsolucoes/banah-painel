import { notFound, redirect } from "next/navigation";
import { Navegacao } from "@/app/clientes/[id]/navegacao";
import { carregarDashboard } from "@/lib/dashboard";
import { sessaoAtual } from "@/lib/sessao";
import { curto } from "@/lib/texto";
import { BarrasPorDia, Rosca } from "./graficos";
import { MensagemDoDia } from "./mensagem-do-dia";

export const dynamic = "force-dynamic";
// O botão da mensagem do dia consulta envio por envio no ML.
export const maxDuration = 120;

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
  c === null ? "—" : (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const reaisInteiro = (c: number) =>
  (c / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  });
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
}: {
  titulo: string;
  cor: string;
  textoEscuro?: boolean;
  valorCentavos: number;
  pedidos: number;
  antesCentavos: number;
  rotuloAntes: string;
  vazio?: string;
}) {
  const v = variacao(valorCentavos, antesCentavos);
  return (
    <div className={`bloco ${textoEscuro ? "escuro" : ""}`} style={{ background: cor }}>
      <div className="bloco-titulo">{titulo}</div>
      {vazio ? (
        <div className="bloco-vazio">{vazio}</div>
      ) : (
        <>
          <div className="bloco-valor">{reaisInteiro(valorCentavos)}</div>
          <div className="bloco-pedidos">
            {pedidos} {pedidos === 1 ? "pedido" : "pedidos"}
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

  const shopeeVazio = d.shopeeConectada ? "Coleta de vendas em breve" : "Shopee não conectada";
  const mesTexto = d.temMes ? `01 a ${dataBr(d.ontem).slice(0, 5)}` : "começa amanhã";

  const top6 = d.topSkus.slice(0, 6);
  const outros = d.topSkus.slice(6).reduce((s, t) => s + t.unidades, 0);
  const unidadesMes = d.topSkus.reduce((s, t) => s + t.unidades, 0);
  const fatias = [
    ...top6.map((t) => ({
      rotulo: `${t.sku} · ${curto(t.titulo ?? "", 34)}`,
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
      <Navegacao clienteId={id} nome={d.nomeCliente} atual="vendas" />

      <div className="linha" style={{ alignItems: "center" }}>
        <div>
          <h1 style={{ margin: 0 }}>Vendas</h1>
          <p className="suave pequeno" style={{ margin: 0 }}>
            Hoje {dataBr(d.hoje)}, até as {d.horaAgora} · mês até ontem (D-1) ·{" "}
            <a href={`/clientes/${id}/vendas/detalhe`}>ver detalhado</a>
          </p>
        </div>
        <MensagemDoDia clienteId={id} />
      </div>

      {d.falhas.length > 0 && (
        <div className="aviso" style={{ borderLeftColor: "var(--alerta)" }}>
          Não carregou agora: {d.falhas.join(", ")}. Recarregue em alguns minutos.
        </div>
      )}

      <section className="blocos">
        <Bloco
          titulo={`Mercado Livre · Mês (${mesTexto})`}
          cor={COR_ML}
          textoEscuro
          valorCentavos={d.mes.MELI.fatCentavos}
          pedidos={d.mes.MELI.pedidos}
          antesCentavos={d.mesAnterior.MELI.fatCentavos}
          rotuloAntes="Mês anterior"
        />
        <Bloco
          titulo={`Shopee · Mês (${mesTexto})`}
          cor={COR_SHOPEE}
          valorCentavos={d.mes.SHOPEE.fatCentavos}
          pedidos={d.mes.SHOPEE.pedidos}
          antesCentavos={d.mesAnterior.SHOPEE.fatCentavos}
          rotuloAntes="Mês anterior"
          vazio={
            d.mes.SHOPEE.pedidos + d.mesAnterior.SHOPEE.pedidos === 0 ? shopeeVazio : undefined
          }
        />
        <Bloco
          titulo="Mercado Livre · Hoje"
          cor="#0e7c8f"
          valorCentavos={d.dia.MELI.fatCentavos}
          pedidos={d.dia.MELI.pedidos}
          antesCentavos={d.diaAnterior.MELI.fatCentavos}
          rotuloAntes="Ontem até esta hora"
        />
        <Bloco
          titulo="Shopee · Hoje"
          cor="#0a5a68"
          valorCentavos={d.dia.SHOPEE.fatCentavos}
          pedidos={d.dia.SHOPEE.pedidos}
          antesCentavos={d.diaAnterior.SHOPEE.fatCentavos}
          rotuloAntes="Ontem até esta hora"
          vazio={
            d.dia.SHOPEE.pedidos + d.diaAnterior.SHOPEE.pedidos === 0 ? shopeeVazio : undefined
          }
        />
      </section>

      <section className="grade-2">
        <div className="painel">
          <h2>6 SKUs mais vendidos no mês</h2>
          {fatias.length === 0 ? (
            <p className="suave">Nenhuma venda no mês ainda.</p>
          ) : (
            <Rosca fatias={fatias} centro={String(unidadesMes)} rotuloCentro="unidades" />
          )}
        </div>
        <div className="painel">
          <h2>Vendas por dia · últimos 30 dias</h2>
          <BarrasPorDia
            dias={d.serie.map((s) => s.dia)}
            series={[
              { nome: "Mercado Livre", cor: COR_ML, valores: d.serie.map((s) => s.MELI) },
              { nome: "Shopee", cor: COR_SHOPEE, valores: d.serie.map((s) => s.SHOPEE) },
            ]}
          />
        </div>
      </section>

      <section className="painel" style={{ marginBottom: 14 }}>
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

      <section className="painel">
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
