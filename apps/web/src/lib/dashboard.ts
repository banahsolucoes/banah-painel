import { clientes, db } from "@banah/db";
import { diaLocal, somarDias } from "@banah/shared";
import { eq, sql } from "drizzle-orm";

const STATUS_FORA = sql`('cancelled', 'invalid')`;
export type Canal = "MELI" | "SHOPEE";

/** Faturamento e pedidos por canal num intervalo de dias (opcionalmente até um instante). */
async function porCanal(clienteId: string, de: string, ate: string, ateInstante?: Date) {
  const corte = ateInstante ? sql`and p.canal_criado_em <= ${ateInstante.toISOString()}` : sql``;
  const linhas = (await db().execute(sql`
    select c.canal::text as canal, count(*)::int as pedidos,
      coalesce(sum(p.total_centavos), 0)::bigint as fat
    from pedidos p join contas_canal c on c.id = p.conta_id
    where p.cliente_id = ${clienteId} and p.dia_venda between ${de} and ${ate}
      and p.status not in ${STATUS_FORA} ${corte}
    group by 1
  `)) as unknown as { canal: Canal; pedidos: number; fat: string }[];
  const r: Record<Canal, { pedidos: number; fatCentavos: number }> = {
    MELI: { pedidos: 0, fatCentavos: 0 },
    SHOPEE: { pedidos: 0, fatCentavos: 0 },
  };
  for (const l of linhas) r[l.canal] = { pedidos: l.pedidos, fatCentavos: Number(l.fat) };
  return r;
}

async function ads(clienteId: string, de: string, ate: string) {
  const [a] = (await db().execute(sql`
    select coalesce(sum(custo_centavos), 0)::bigint as custo,
      coalesce(sum(receita_centavos), 0)::bigint as receita,
      coalesce(sum(cliques), 0)::bigint as cliques
    from ads_diario where cliente_id = ${clienteId} and dia between ${de} and ${ate}
  `)) as unknown as { custo: string; receita: string; cliques: string }[];
  const custo = Number(a?.custo ?? 0);
  const receita = Number(a?.receita ?? 0);
  const cliques = Number(a?.cliques ?? 0);
  return {
    custoCentavos: custo,
    receitaCentavos: receita,
    cliques,
    cpcCentavos: cliques > 0 ? Math.round(custo / cliques) : null,
    roas: custo > 0 ? receita / custo : null,
    acosPct: receita > 0 ? (custo / receita) * 100 : null,
  };
}

/** Mesmo dia do mês anterior, limitado ao último dia daquele mês. */
function mesmoDiaMesAnterior(dia: string): { inicio: string; dia: string } {
  const [a, m, d] = dia.split("-").map(Number) as [number, number, number];
  const ano = m === 1 ? a - 1 : a;
  const mes = m === 1 ? 12 : m - 1;
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const mm = String(mes).padStart(2, "0");
  return {
    inicio: `${ano}-${mm}-01`,
    dia: `${ano}-${mm}-${String(Math.min(d, ultimo)).padStart(2, "0")}`,
  };
}

export async function carregarDashboard(clienteId: string) {
  const agora = new Date();
  const hoje = diaLocal(agora);
  const ontem = somarDias(hoje, -1);
  const inicioMes = `${hoje.slice(0, 8)}01`;

  // Mês até ontem (D-1) contra o mesmo trecho do mês anterior.
  const temMes = ontem >= inicioMes;
  const ant = mesmoDiaMesAnterior(ontem);
  // Hoje até agora contra ontem até o mesmo horário.
  const ontemMesmaHora = new Date(agora.getTime() - 864e5);

  const inicio30 = somarDias(hoje, -29);
  const [mes, mesAnterior, dia, diaAnterior, adsOntem, adsMes, adsMesAnterior] = await Promise.all([
    temMes ? porCanal(clienteId, inicioMes, ontem) : porCanal(clienteId, hoje, ontem),
    porCanal(clienteId, ant.inicio, ant.dia),
    porCanal(clienteId, hoje, hoje),
    porCanal(clienteId, ontem, ontem, ontemMesmaHora),
    ads(clienteId, ontem, ontem),
    temMes ? ads(clienteId, inicioMes, ontem) : ads(clienteId, hoje, ontem),
    ads(clienteId, ant.inicio, ant.dia),
  ]);

  // Vendas por dia, por canal, últimos 30 dias.
  const serieBruta = (await db().execute(sql`
    select p.dia_venda::text as dia, c.canal::text as canal,
      coalesce(sum(p.total_centavos), 0)::bigint as fat
    from pedidos p join contas_canal c on c.id = p.conta_id
    where p.cliente_id = ${clienteId} and p.dia_venda between ${inicio30} and ${hoje}
      and p.status not in ${STATUS_FORA}
    group by 1, 2
  `)) as unknown as { dia: string; canal: Canal; fat: string }[];
  const serie: { dia: string; MELI: number; SHOPEE: number }[] = [];
  for (let i = 0; i < 30; i++) {
    const d = somarDias(inicio30, i);
    serie.push({ dia: d, MELI: 0, SHOPEE: 0 });
  }
  for (const l of serieBruta) {
    const s = serie.find((x) => x.dia === l.dia);
    if (s) s[l.canal] = Number(l.fat);
  }

  // Ads por dia, últimos 30 dias.
  const adsSerie = (await db().execute(sql`
    with dias as (
      select generate_series(${inicio30}::date, ${hoje}::date, '1 day')::date as dia
    )
    select d.dia::text as dia, coalesce(sum(a.custo_centavos), 0)::bigint as custo,
      coalesce(sum(a.receita_centavos), 0)::bigint as receita
    from dias d left join ads_diario a on a.dia = d.dia and a.cliente_id = ${clienteId}
    group by d.dia order by d.dia
  `)) as unknown as { dia: string; custo: string; receita: string }[];

  // 6 SKUs mais vendidos no mês (unidades), anúncios do mesmo SKU somados.
  const topSkus = (await db().execute(sql`
    with chave as (
      select item_id, coalesce(nullif(trim(sku), ''), item_id) as chave, titulo
      from anuncios where cliente_id = ${clienteId}
    )
    select coalesce(c.chave, nullif(trim(pi.sku), ''), pi.item_id) as sku,
      min(coalesce(c.titulo, pi.titulo)) as titulo,
      sum(pi.quantidade)::int as unidades,
      sum(pi.quantidade * pi.preco_unit_centavos)::bigint as fat
    from pedido_itens pi
    join pedidos p on p.cliente_id = pi.cliente_id and p.order_id = pi.order_id
    left join chave c on c.item_id = pi.item_id
    where pi.cliente_id = ${clienteId} and p.dia_venda between ${inicioMes} and ${hoje}
      and p.status not in ${STATUS_FORA}
    group by 1 order by unidades desc, fat desc
  `)) as unknown as { sku: string; titulo: string | null; unidades: number; fat: string }[];

  const shopeeConectada =
    (
      (await db().execute(sql`
        select 1 from contas_canal where cliente_id = ${clienteId} and canal = 'SHOPEE' limit 1
      `)) as unknown[]
    ).length > 0;

  const cliente = await db().query.clientes.findFirst({ where: eq(clientes.id, clienteId) });

  return {
    nomeCliente: cliente?.nome ?? "",
    hoje,
    ontem,
    temMes,
    horaAgora: agora.toLocaleTimeString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      hour: "2-digit",
      minute: "2-digit",
    }),
    mes,
    mesAnterior,
    dia,
    diaAnterior,
    adsOntem,
    adsMes,
    adsMesAnterior,
    serie,
    adsSerie: adsSerie.map((a) => ({
      dia: a.dia,
      custo: Number(a.custo),
      receita: Number(a.receita),
    })),
    topSkus: topSkus.map((t) => ({ ...t, fat: Number(t.fat) })),
    shopeeConectada,
  };
}
