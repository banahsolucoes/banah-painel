import {
  alterarPreco,
  alterarPrecoNaPromocao,
  buscarItemPreco,
  buscarPrecoVenda,
  criarDescontoProprio,
  entrarNaPromocao,
  erroDePromocao,
  type MlPromocaoDoItem,
  mensagemDoErro,
  promocoesDoItem,
  removerDescontoProprio,
} from "@banah/connector-ml";
import {
  checarNovoPreco,
  checarPeriodo,
  checarPrecoPromocional,
  fraseDaFaixa,
  type LimitesPromocao,
} from "@banah/core";
import { type Centavos, deReais, diaLocal, formatarReais } from "@banah/shared";
import { NOME_PROMOCAO } from "./ml";

/** Chave do desconto próprio na lista de destinos; campanha usa "TIPO:id". */
export const PROPRIO = "PROPRIO";
/** Campanhas em que o vendedor escolhe o preço e não precisa reservar estoque. */
const CAMPANHAS = new Set(["DEAL", "SELLER_CAMPAIGN"]);
const PARTICIPANDO = new Set(["started", "pending", "sync_requested"]);

export type Destino = LimitesPromocao & {
  chave: string;
  tipo: string;
  id: string;
  nome: string;
  participando: boolean;
  precoCentavos: number | null;
  sugeridoCentavos: number | null;
  inicio: string | null;
  fim: string | null;
};
export type EstadoItem = {
  itemId: string;
  cheioCentavos: number | null;
  destinos: Destino[];
  /** Promoções de que participa e que esta tela não altera (automáticas, relâmpago…). */
  outras: { nome: string; precoCentavos: number | null; fim: string | null }[];
};
export type PedidoMassa = {
  itemId: string;
  destino: string;
  /** Preço cheio que a pessoa estava vendo; se mudou no ML, a linha não é enviada. */
  cheioVistoCentavos: number;
  /** null = manter o preço cheio. */
  cheioNovoCentavos: number | null;
  /** null = só trocar o preço cheio, sem promoção. */
  finalCentavos: number | null;
  inicio: string;
  fim: string;
  confirmado: boolean;
};
export type ResultadoMassa = {
  itemId: string;
  ok: boolean;
  mensagem: string;
  /** Preenchido quando o preço cheio foi trocado, mesmo que a promoção tenha falhado. */
  precoAlterado: { de: number; para: number } | null;
  /** O que foi pedido ao ML, para o histórico. null = parou na conferência, nada foi enviado. */
  descricao: string | null;
  estado: EstadoItem | null;
};

const SITUACAO: Record<string, string> = {
  paused: "pausado",
  closed: "encerrado",
  under_review: "em revisão",
  inactive: "inativo",
};

const reais = (c: number) => formatarReais(c as Centavos);
const valor = (v: number | null | undefined) => (v ? deReais(v) : null);
const data = (d: string) => d.split("-").reverse().join("/");

export function montarEstado(itemId: string, promos: MlPromocaoDoItem[]): EstadoItem {
  const proprios = promos.filter((p) => p.type === "PRICE_DISCOUNT");
  const ativo = proprios.find((p) => PARTICIPANDO.has(p.status));
  const convite = proprios.find((p) => p.status === "candidate");
  const destino = (
    p: MlPromocaoDoItem | undefined,
    limites: MlPromocaoDoItem | undefined,
    chave: string,
    nome: string,
  ): Destino => ({
    chave,
    tipo: p?.type ?? "PRICE_DISCOUNT",
    id: p?.id ?? "",
    nome,
    participando: p !== undefined && PARTICIPANDO.has(p.status),
    precoCentavos: valor(p?.price),
    minCentavos: valor(limites?.min_discounted_price),
    maxCentavos: valor(limites?.max_discounted_price),
    sugeridoCentavos: valor(limites?.suggested_discounted_price),
    inicio: p?.start_date ?? null,
    fim: p?.finish_date ?? null,
  });
  return {
    itemId,
    cheioCentavos: valor(promos.find((p) => p.original_price)?.original_price),
    destinos: [
      destino(ativo ?? convite, convite, PROPRIO, "Desconto próprio"),
      ...promos
        .filter((p) => CAMPANHAS.has(p.type) && p.status !== "finished")
        .map((p) => destino(p, p, `${p.type}:${p.id}`, p.name || NOME_PROMOCAO[p.type] || p.type)),
    ],
    outras: promos
      .filter(
        (p) => p.type !== "PRICE_DISCOUNT" && !CAMPANHAS.has(p.type) && PARTICIPANDO.has(p.status),
      )
      .map((p) => ({
        nome: p.name || NOME_PROMOCAO[p.type] || p.type,
        precoCentavos: valor(p.price ?? p.offers?.[0]?.new_price),
        fim: p.finish_date ?? p.offers?.[0]?.end_date ?? null,
      })),
  };
}

export async function lerEstado(token: string, itemId: string) {
  return montarEstado(itemId, await promocoesDoItem(token, itemId));
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A remoção no ML não é imediata: espera o desconto sair antes de criar outro. */
async function esperarSair(token: string, itemId: string, intervaloMs: number) {
  for (let i = 0; i < 4; i++) {
    const promos = await promocoesDoItem(token, itemId).catch(() => null);
    if (promos && !promos.some((p) => p.type === "PRICE_DISCOUNT" && p.status !== "candidate"))
      return;
    await esperar(intervaloMs);
  }
}

/**
 * Leva uma linha da tela ao Mercado Livre: confere tudo, troca o preço cheio se pedido e
 * cria a promoção. O ML não edita desconto próprio, então o antigo sai antes de o novo
 * entrar; se o novo for recusado, tenta devolver o antigo.
 */
export async function aplicarLinha(
  token: string,
  p: PedidoMassa,
  intervaloMs = 1500,
): Promise<ResultadoMassa> {
  const { itemId } = p;
  let precoAlterado: ResultadoMassa["precoAlterado"] = null;
  let descricao: string | null = null;
  let removido: Destino | null = null;
  const fechar = async (ok: boolean, mensagem: string): Promise<ResultadoMassa> => ({
    itemId,
    ok,
    mensagem,
    precoAlterado,
    descricao,
    estado: await lerEstado(token, itemId).catch(() => null),
  });

  try {
    const [item, venda, antes] = await Promise.all([
      buscarItemPreco(token, itemId),
      buscarPrecoVenda(token, itemId).catch(() => null),
      lerEstado(token, itemId),
    ]);
    const atual = deReais(venda?.regular_amount ?? item.original_price ?? item.price);
    if (item.status !== "active")
      return fechar(
        false,
        `O anúncio está ${SITUACAO[item.status] ?? `"${item.status}"`} no Mercado Livre. Nada foi alterado. Ative o anúncio e envie de novo.`,
      );
    if (atual !== p.cheioVistoCentavos)
      return fechar(
        false,
        `O preço cheio no ML agora é ${reais(atual)}, diferente do que estava na tela. Confira e envie de novo.`,
      );

    const mudaPreco = p.cheioNovoCentavos !== null && p.cheioNovoCentavos !== atual;
    const cheio = mudaPreco ? (p.cheioNovoCentavos as number) : atual;
    if (mudaPreco) {
      const c = checarNovoPreco(atual, cheio, p.confirmado);
      if (!c.ok) return fechar(false, c.motivo);
    }
    if (p.finalCentavos === null && !mudaPreco) return fechar(false, "Nada para enviar.");

    const alvo = antes.destinos.find((d) => d.chave === p.destino);
    if (!alvo) return fechar(false, "Esta campanha não está mais disponível para o anúncio.");
    const proprio = alvo.chave === PROPRIO;
    const semLimite = { minCentavos: null, maxCentavos: null };

    if (p.finalCentavos !== null) {
      const motivo =
        checarPrecoPromocional({
          cheioCentavos: cheio,
          finalCentavos: p.finalCentavos,
          // Com preço cheio novo, a faixa lida agora ainda é a do preço antigo.
          limites: mudaPreco ? semLimite : alvo,
          descontoProprio: proprio,
        }) ?? (proprio ? checarPeriodo(p.inicio, p.fim, diaLocal()) : null);
      if (motivo) return fechar(false, motivo);
      if (proprio && alvo.participando) {
        if (!p.confirmado)
          return fechar(false, "O anúncio já tem desconto próprio. Confirme a substituição.");
        descricao = "substituiu o desconto próprio";
        await removerDescontoProprio(token, itemId);
        removido = alvo;
        await esperarSair(token, itemId, intervaloMs);
      }
    }

    if (mudaPreco) {
      descricao ??= `preço cheio ${reais(cheio)}`;
      await alterarPreco(token, item, cheio / 100);
      precoAlterado = { de: atual, para: cheio };
      if (p.finalCentavos === null)
        return fechar(true, `Preço cheio alterado de ${reais(atual)} para ${reais(cheio)}.`);
    }
    const final = p.finalCentavos as number;

    if (proprio) {
      descricao = `${removido ? "substituiu o desconto próprio: " : "desconto próprio: "}${reais(cheio)} por ${reais(final)}, de ${data(p.inicio)} a ${data(p.fim)}`;
      await criarDescontoProprio(token, itemId, {
        precoReais: final / 100,
        inicio: p.inicio,
        fim: p.fim,
      });
    } else {
      descricao = `"${alvo.nome}" a ${reais(final)}`;
      // Subir o preço cheio tira o anúncio da campanha, então relê se ainda participa.
      const agora = mudaPreco
        ? (await lerEstado(token, itemId)).destinos.find((d) => d.chave === p.destino)
        : alvo;
      if (!agora) throw new Error("Com o preço novo, o ML não oferece mais esta campanha.");
      const promo = { id: agora.id, type: agora.tipo };
      if (agora.participando) await alterarPrecoNaPromocao(token, itemId, promo, final / 100);
      else await entrarNaPromocao(token, itemId, promo, { precoReais: final / 100 });
    }
    return fechar(
      true,
      proprio
        ? `Promoção criada: ${reais(final)}, de ${data(p.inicio)} a ${data(p.fim)}.`
        : `Preço promocional em "${alvo.nome}": ${reais(final)}.`,
    );
  } catch (e) {
    const partes = [erroDePromocao(e)];
    if (removido) partes.push(await devolver(token, itemId, removido));
    if (precoAlterado)
      partes.push(
        `O preço cheio já foi alterado de ${reais(precoAlterado.de)} para ${reais(precoAlterado.para)}.`,
      );
    const r = await fechar(false, "");
    const faixa = r.estado?.destinos.find((d) => d.chave === p.destino);
    if (faixa && p.finalCentavos !== null) partes.splice(1, 0, fraseDaFaixa(faixa));
    return { ...r, mensagem: partes.filter(Boolean).join(" ") };
  }
}

/** Recria o desconto próprio que saiu, com o preço e o fim antigos. */
async function devolver(token: string, itemId: string, d: Destino): Promise<string> {
  const hoje = diaLocal();
  const inicio = d.inicio && d.inicio.slice(0, 10) > hoje ? d.inicio.slice(0, 10) : hoje;
  const fim = d.fim?.slice(0, 10);
  const perdido = "Atenção: o desconto antigo saiu e não consegui devolver";
  if (!d.precoCentavos || !fim || fim < inicio) return `${perdido}.`;
  try {
    await criarDescontoProprio(token, itemId, { precoReais: d.precoCentavos / 100, inicio, fim });
    return `O desconto antigo (${reais(d.precoCentavos)}) foi mantido.`;
  } catch (e) {
    return `${perdido}: ${mensagemDoErro(e)}`;
  }
}
