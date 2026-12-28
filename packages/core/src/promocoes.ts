/** Limites do desconto próprio (PRICE_DISCOUNT) na documentação do Mercado Livre. */
export const DESCONTO_MIN_PCT = 5;
export const DESCONTO_MAX_PCT = 80;
/** Duração máxima, contando o dia de início e o de fim. */
export const DESCONTO_MAX_DIAS = 14;

/** Qual campo a pessoa digitou; os outros dois são calculados a partir dele. */
export type BaseDesconto = "pct" | "valor" | "final";

export type Desconto = { finalCentavos: number; valorCentavos: number; pct: number };

/**
 * Preço final, desconto em R$ e em % a partir de um dos três.
 * `quantia` é porcentagem quando a base é "pct" e centavos nas outras.
 * Arredonda o preço para baixo: para cima, 5% viraria 4,97% e o ML recusaria.
 */
export function calcularDesconto(
  cheioCentavos: number,
  base: BaseDesconto,
  quantia: number | null,
): Desconto | null {
  if (quantia === null || !Number.isFinite(quantia) || cheioCentavos <= 0) return null;
  const final =
    base === "pct"
      ? Math.floor(cheioCentavos * (1 - quantia / 100) + 1e-6)
      : base === "valor"
        ? cheioCentavos - quantia
        : quantia;
  const valor = cheioCentavos - final;
  return { finalCentavos: final, valorCentavos: valor, pct: (valor / cheioCentavos) * 100 };
}

/** "12,5" → 12.5. null quando não é número. */
export function lerPorcentagem(texto: string): number | null {
  const t = texto.replace("%", "").trim().replace(",", ".");
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

export type LimitesPromocao = { minCentavos: number | null; maxCentavos: number | null };

const emReais = (c: number) =>
  (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\s/u, " ");

/** Frase com a faixa de preço aceita pelo ML, ou "" quando ele não informou. */
export function fraseDaFaixa(l: LimitesPromocao): string {
  if (l.minCentavos !== null && l.maxCentavos !== null)
    return `O ML aceita de ${emReais(l.minCentavos)} a ${emReais(l.maxCentavos)}.`;
  if (l.minCentavos !== null) return `O valor mínimo é ${emReais(l.minCentavos)}.`;
  if (l.maxCentavos !== null) return `O valor máximo é ${emReais(l.maxCentavos)}.`;
  return "";
}

/** Confere o preço promocional antes de enviar. Devolve o motivo da recusa ou null. */
export function checarPrecoPromocional(p: {
  cheioCentavos: number;
  finalCentavos: number | null;
  limites: LimitesPromocao;
  /** Desconto próprio tem a regra de 5% a 80%; campanha segue só a faixa do ML. */
  descontoProprio: boolean;
}): string | null {
  const { cheioCentavos: cheio, finalCentavos: final, limites } = p;
  if (final === null) return "Preencha o desconto ou o valor final.";
  if (final <= 0) return "O valor final precisa ser maior que zero.";
  if (final >= cheio) return "O valor final precisa ser menor que o preço cheio.";
  if (limites.minCentavos !== null && final < limites.minCentavos)
    return `O valor mínimo é ${emReais(limites.minCentavos)}. Você colocou ${emReais(final)}.`;
  if (limites.maxCentavos !== null && final > limites.maxCentavos)
    return `O valor máximo é ${emReais(limites.maxCentavos)}. Você colocou ${emReais(final)}.`;
  if (p.descontoProprio) {
    const pct = (1 - final / cheio) * 100;
    if (pct < DESCONTO_MIN_PCT) {
      const teto = Math.floor(cheio * (1 - DESCONTO_MIN_PCT / 100) + 1e-6);
      return `O desconto mínimo é ${DESCONTO_MIN_PCT}%: o valor final pode ser no máximo ${emReais(teto)}.`;
    }
    if (pct >= DESCONTO_MAX_PCT) {
      const piso = Math.floor(cheio * (1 - DESCONTO_MAX_PCT / 100) + 1e-6) + 1;
      return `O desconto precisa ser menor que ${DESCONTO_MAX_PCT}%: o valor mínimo é ${emReais(piso)}.`;
    }
  }
  return null;
}

/** Confere o período do desconto próprio. Datas "2026-12-28". */
export function checarPeriodo(inicio: string, fim: string, hoje: string): string | null {
  const dia = /^\d{4}-\d{2}-\d{2}$/;
  if (!dia.test(inicio) || !dia.test(fim)) return "Preencha as datas de início e fim.";
  if (inicio < hoje) return "O início não pode ser antes de hoje.";
  if (fim < inicio) return "O fim precisa ser depois do início.";
  const dias =
    Math.round((Date.parse(`${fim}T12:00Z`) - Date.parse(`${inicio}T12:00Z`)) / 864e5) + 1;
  if (dias > DESCONTO_MAX_DIAS)
    return `O desconto próprio dura no máximo ${DESCONTO_MAX_DIAS} dias; este tem ${dias}.`;
  return null;
}
