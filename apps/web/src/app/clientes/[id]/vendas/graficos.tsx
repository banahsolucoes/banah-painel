/** Gráficos em SVG puro, desenhados no servidor (sem biblioteca, sem JavaScript no navegador). */

export const CORES_PIZZA = [
  "#0e7c8f",
  "#f2c230",
  "#45b8c4",
  "#ee4d2d",
  "#5ccf8e",
  "#6d4bb0",
  "#9fc3c9",
];

/** "R$ 1.688" → "R$1.688" (o Intl põe um espaço fixo depois do R$). */
const semEspacoReal = (t: string) => t.replace(/R\$\s/u, "R$");

const reaisCurto = (centavos: number) => {
  const r = centavos / 100;
  if (r >= 1000) return `R$${(r / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  return semEspacoReal(
    r.toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
      maximumFractionDigits: 0,
    }),
  );
};
const diaMes = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const diaSemana = (d: string) => SEMANA[new Date(`${d}T12:00:00Z`).getUTCDay()] ?? "";

/** Rosca: fatias com legenda ao lado. */
export function Rosca({
  fatias,
  centro,
  rotuloCentro,
}: {
  fatias: { rotulo: string; sub?: string; valor: number; detalhe?: string }[];
  centro: string;
  rotuloCentro: string;
}) {
  const total = fatias.reduce((s, f) => s + f.valor, 0);
  const R = 70;
  const r = 44;
  let angulo = -Math.PI / 2;
  const arcos = fatias.map((f, i) => {
    const frac = total > 0 ? f.valor / total : 0;
    const a0 = angulo;
    const a1 = angulo + frac * Math.PI * 2 - (frac >= 1 ? 0.0001 : 0);
    angulo = a1;
    const grande = a1 - a0 > Math.PI ? 1 : 0;
    const p = (raio: number, a: number) =>
      `${100 + raio * Math.cos(a)} ${100 + raio * Math.sin(a)}`;
    const d = `M ${p(R, a0)} A ${R} ${R} 0 ${grande} 1 ${p(R, a1)} L ${p(r, a1)} A ${r} ${r} 0 ${grande} 0 ${p(r, a0)} Z`;
    return <path key={f.rotulo} d={d} fill={CORES_PIZZA[i % CORES_PIZZA.length]} />;
  });

  return (
    <div className="rosca">
      <svg viewBox="0 0 200 200" role="img" aria-label="Participação por SKU">
        {total > 0 ? (
          arcos
        ) : (
          <circle
            cx="100"
            cy="100"
            r={(R + r) / 2}
            fill="none"
            stroke="var(--borda)"
            strokeWidth={R - r}
          />
        )}
        <text x="100" y="98" textAnchor="middle" className="rosca-centro">
          {centro}
        </text>
        <text x="100" y="116" textAnchor="middle" className="rosca-rotulo">
          {rotuloCentro}
        </text>
      </svg>
      <ul className="legenda">
        {fatias.map((f, i) => (
          <li key={f.rotulo}>
            <span className="bolinha" style={{ background: CORES_PIZZA[i % CORES_PIZZA.length] }} />
            <span className="legenda-texto" title={f.rotulo}>
              {f.rotulo}
              {f.sub && <span className="legenda-sub">{f.sub}</span>}
            </span>
            <span className="legenda-valor">
              {total > 0 ? `${Math.round((f.valor / total) * 100)}%` : "—"}
              {f.detalhe && <span className="suave"> · {f.detalhe}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Barras verticais por dia, empilhando séries (ex.: ML + Shopee). Valores em centavos. */
export function BarrasPorDia({
  dias,
  series,
}: {
  dias: string[];
  series: { nome: string; cor: string; valores: number[] }[];
}) {
  const W = 640;
  const H = 236;
  const base = 196;
  const topo = 16;
  const totais = dias.map((_, i) => series.reduce((s, x) => s + (x.valores[i] ?? 0), 0));
  const max = Math.max(1, ...totais);
  const passo = W / dias.length;
  const larg = Math.max(4, passo * 0.56);

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="grafico" role="img" aria-label="Vendas por dia">
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line
            key={f}
            x1="0"
            x2={W}
            y1={base - (base - topo) * f}
            y2={base - (base - topo) * f}
            className="grade"
          />
        ))}
        <text x="2" y={topo - 4} className="eixo">
          {reaisCurto(max)}
        </text>
        {dias.map((d, i) => {
          let y = base;
          const x = i * passo + (passo - larg) / 2;
          return (
            <g key={d}>
              <title>
                {`${diaMes(d)}: ${series.map((s) => `${s.nome} ${reaisCurto(s.valores[i] ?? 0)}`).join(" · ")}`}
              </title>
              {series.map((s) => {
                const h = ((s.valores[i] ?? 0) / max) * (base - topo);
                y -= h;
                return h > 0 ? (
                  <rect key={s.nome} x={x} y={y} width={larg} height={h} rx="2" fill={s.cor} />
                ) : null;
              })}
              <text x={x + larg / 2} y={H - 22} textAnchor="middle" className="eixo-semana">
                {diaSemana(d)}
              </text>
              <text x={x + larg / 2} y={H - 8} textAnchor="middle" className="eixo">
                {diaMes(d)}
              </text>
            </g>
          );
        })}
        {dias.map((d, i) => {
          const x = i * passo + (passo - larg) / 2;
          // Balão com o total do dia e a parte de cada série (ML, Shopee).
          const LARG = 132;
          const ALT = 30 + series.length * 14;
          const rotuloX = Math.min(W - LARG / 2, Math.max(LARG / 2, x + larg / 2));
          const rotuloY = 2;
          return (
            <g key={`h${d}`} className="coluna">
              <rect x={i * passo} y={0} width={passo} height={base} className="coluna-area" />
              <g className="coluna-rotulo">
                <rect x={rotuloX - LARG / 2} y={rotuloY} width={LARG} height={ALT} rx="6" />
                <text x={rotuloX} y={rotuloY + 12} textAnchor="middle" className="rotulo-dia">
                  {`${diaSemana(d)} ${diaMes(d)}`}
                </text>
                <text x={rotuloX} y={rotuloY + 25} textAnchor="middle" className="rotulo-valor">
                  {`Total ${reaisCurto(totais[i] ?? 0)}`}
                </text>
                {series.map((sr, k) => (
                  <g key={sr.nome}>
                    <circle
                      cx={rotuloX - LARG / 2 + 12}
                      cy={rotuloY + 35 + k * 14}
                      r="4"
                      fill={sr.cor}
                    />
                    <text
                      x={rotuloX - LARG / 2 + 21}
                      y={rotuloY + 39 + k * 14}
                      className="rotulo-serie"
                    >
                      {`${sr.nome} ${reaisCurto(sr.valores[i] ?? 0)}`}
                    </text>
                  </g>
                ))}
              </g>
            </g>
          );
        })}
      </svg>
      <div className="legenda-linha">
        {series.map((s) => (
          <span key={s.nome}>
            <span className="bolinha" style={{ background: s.cor }} /> {s.nome}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Investimento (barras) e receita de ads (linha) por dia. */
export function AdsPorDia({ dados }: { dados: { dia: string; custo: number; receita: number }[] }) {
  const W = 640;
  const H = 220;
  const base = 190;
  const topo = 16;
  const maxC = Math.max(1, ...dados.map((d) => d.custo));
  const maxR = Math.max(1, ...dados.map((d) => d.receita));
  const passo = W / Math.max(1, dados.length);
  const larg = Math.max(4, passo * 0.6);
  const yR = (v: number) => base - (v / maxR) * (base - topo);
  const linha = dados
    .map((d, i) => `${i === 0 ? "M" : "L"} ${i * passo + passo / 2} ${yR(d.receita)}`)
    .join(" ");

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="grafico" role="img" aria-label="Ads por dia">
        {[0.5, 1].map((f) => (
          <line
            key={f}
            x1="0"
            x2={W}
            y1={base - (base - topo) * f}
            y2={base - (base - topo) * f}
            className="grade"
          />
        ))}
        <path d={linha} fill="none" stroke="var(--destaque)" strokeWidth="2.5" />
        {dados.map((d, i) => {
          const h = (d.custo / maxC) * (base - topo);
          const x = i * passo + (passo - larg) / 2;
          return (
            <g key={d.dia}>
              <title>{`${diaMes(d.dia)}: investido ${reaisCurto(d.custo)} · receita ${reaisCurto(d.receita)}`}</title>
              {h > 0 && (
                <rect
                  x={x}
                  y={base - h}
                  width={larg}
                  height={h}
                  rx="2"
                  fill="var(--tom-ads)"
                  opacity="0.85"
                />
              )}
              {(i % 5 === 0 || i === dados.length - 1) && (
                <text x={x + larg / 2} y={H - 8} textAnchor="middle" className="eixo">
                  {diaMes(d.dia)}
                </text>
              )}
            </g>
          );
        })}
        {dados.map((d, i) => {
          const h = (d.custo / maxC) * (base - topo);
          const x = i * passo + (passo - larg) / 2;
          const rotuloX = Math.min(W - 60, Math.max(60, x + larg / 2));
          const rotuloY = Math.max(0, Math.min(base - h, yR(d.receita)) - 46);
          return (
            <g key={`h${d.dia}`} className="coluna">
              <rect x={i * passo} y={0} width={passo} height={base} className="coluna-area" />
              <g className="coluna-rotulo">
                <rect x={rotuloX - 60} y={rotuloY} width="120" height="40" rx="6" />
                <text x={rotuloX} y={rotuloY + 12} textAnchor="middle" className="rotulo-dia">
                  {diaMes(d.dia)}
                </text>
                <text x={rotuloX} y={rotuloY + 24} textAnchor="middle" className="rotulo-valor">
                  {`Investido ${reaisCurto(d.custo)}`}
                </text>
                <text x={rotuloX} y={rotuloY + 35} textAnchor="middle" className="rotulo-valor">
                  {`Receita ${reaisCurto(d.receita)}`}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
      <div className="legenda-linha">
        <span>
          <span className="bolinha" style={{ background: "var(--tom-ads)" }} /> Investido (barras,
          escala própria)
        </span>
        <span>
          <span className="bolinha" style={{ background: "var(--destaque)" }} /> Receita de ads
          (linha, escala própria)
        </span>
      </div>
    </div>
  );
}
