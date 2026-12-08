import {
  coletarAds,
  coletarAnuncios,
  coletarFretes,
  coletarLogisticas,
  coletarPedidos,
  coletarReputacao,
  mlGet,
  obterAccessToken,
} from "@banah/connector-ml";
import { coletarPedidosShopee, obterTokenShopee } from "@banah/connector-shopee";
import { contasCanal, db } from "@banah/db";
import { enfileirar, type Handler } from "@banah/jobs";
import { diaLocal, log, somarDias } from "@banah/shared";
import { eq } from "drizzle-orm";
import { chaveTokens, mlApp, shopeeApp } from "./config";

/** Dias de histórico de pedidos puxados na conexão (60 da previsão + folga). */
export const DIAS_CARGA_INICIAL = 91;
const DIAS_POR_JANELA = 13;
/** Dias de histórico de Product Ads puxados na conexão. */
const DIAS_CARGA_ADS = 30;
/**
 * Versão da carga inicial. Subir este número faz todas as contas recarregarem o
 * histórico uma vez (usado quando a coleta passa a gravar campos novos).
 * v2: tarifa de venda e id do envio nos pedidos; histórico de ads.
 */
const VERSAO_CARGA = 2;

async function contaComToken(contaId: string) {
  const conta = await db().query.contasCanal.findFirst({ where: eq(contasCanal.id, contaId) });
  if (!conta) throw new Error(`Conta ${contaId} não existe mais`);
  const token = await obterAccessToken(db(), contaId, mlApp(), chaveTokens());
  return { conta, token };
}

type PayloadPedidos = {
  contaId: string;
  campo: "date_created" | "date_last_updated";
  de: string;
  ate: string;
  conferencia: string;
};

/**
 * Tarefas que o executor sabe rodar. Cada fase acrescenta as suas aqui.
 */
export const handlers: Record<string, Handler> = {
  /** O token continua válido e renovando sozinho. */
  "ml.verificar_token": async (job) => {
    const { contaId } = job.payload as { contaId: string };
    const { token } = await contaComToken(contaId);
    const eu = await mlGet<{ id: number; nickname: string }>(token, "/users/me");
    await db()
      .update(contasCanal)
      .set({ apelido: eu.nickname, atualizadoEm: new Date() })
      .where(eq(contasCanal.id, contaId));
    log.info("token ML conferido", { contaId, sellerId: eu.id });
  },

  /** Ao conectar: anúncios agora, 91 dias de pedidos e 30 dias de ads, em tarefas curtas. */
  "ml.carga_inicial": async (job) => {
    const { contaId } = job.payload as { contaId: string };
    const v = `v${VERSAO_CARGA}`;
    await enfileirar(db(), {
      clienteId: job.clienteId,
      tipo: "ml.anuncios",
      chaveUnica: `ml.anuncios:${contaId}:carga:${v}`,
      payload: { contaId },
    });
    const agora = Date.now();
    for (let fim = 0; fim < DIAS_CARGA_INICIAL; fim += DIAS_POR_JANELA) {
      const ate = new Date(agora - fim * 864e5);
      const de = new Date(agora - Math.min(fim + DIAS_POR_JANELA, DIAS_CARGA_INICIAL) * 864e5);
      await enfileirar(db(), {
        clienteId: job.clienteId,
        tipo: "ml.pedidos",
        chaveUnica: `ml.pedidos:${contaId}:carga:${v}:${fim}`,
        payload: {
          contaId,
          campo: "date_created",
          de: de.toISOString(),
          ate: ate.toISOString(),
          conferencia: `ml.pedidos.carga.${String(fim).padStart(2, "0")}`,
        } satisfies PayloadPedidos,
      });
    }
    const hoje = diaLocal();
    for (let i = 1; i <= DIAS_CARGA_ADS; i++) {
      const dia = somarDias(hoje, -i);
      await enfileirar(db(), {
        clienteId: job.clienteId,
        tipo: "ml.ads",
        chaveUnica: `ml.ads:${contaId}:carga:${v}:${dia}`,
        payload: { contaId, dia },
      });
    }
  },

  "ml.anuncios": async (job) => {
    const { contaId } = job.payload as { contaId: string };
    const { conta, token } = await contaComToken(contaId);
    const r = await coletarAnuncios(db(), conta, token);
    log.info("anúncios coletados", { contaId, ...r });
  },

  "ml.pedidos": async (job) => {
    const p = job.payload as PayloadPedidos;
    const { conta, token } = await contaComToken(p.contaId);
    const r = await coletarPedidos(
      db(),
      conta,
      token,
      { campo: p.campo, de: new Date(p.de), ate: new Date(p.ate) },
      { tipo: p.conferencia, dia: diaLocal() },
    );
    log.info("pedidos coletados", { contaId: p.contaId, ...r });
  },

  "ml.fretes": async (job) => {
    const { contaId } = job.payload as { contaId: string };
    const { conta, token } = await contaComToken(contaId);
    const r = await coletarFretes(db(), conta, token);
    log.info("fretes coletados", { contaId, ...r });
  },

  "ml.logisticas": async (job) => {
    const { contaId } = job.payload as { contaId: string };
    const { conta, token } = await contaComToken(contaId);
    const r = await coletarLogisticas(db(), conta, token);
    log.info("modalidades de envio classificadas", { contaId, ...r });
  },

  "ml.reputacao": async (job) => {
    const { contaId } = job.payload as { contaId: string };
    const { conta, token } = await contaComToken(contaId);
    const r = await coletarReputacao(db(), conta, token);
    log.info("reputação coletada", { contaId, nivel: r.nivel });
  },

  "shopee.pedidos": async (job) => {
    const p = job.payload as {
      contaId: string;
      campo: "create_time" | "update_time";
      de: string;
      ate: string;
      conferencia: string;
    };
    const conta = await db().query.contasCanal.findFirst({ where: eq(contasCanal.id, p.contaId) });
    if (!conta) throw new Error(`Conta ${p.contaId} não existe mais`);
    const app = shopeeApp();
    const { token } = await obterTokenShopee(db(), conta.id, app, chaveTokens());
    const r = await coletarPedidosShopee(
      db(),
      conta,
      app,
      token,
      { campo: p.campo, de: new Date(p.de), ate: new Date(p.ate) },
      { tipo: p.conferencia, dia: diaLocal() },
    );
    log.info("pedidos Shopee coletados", { contaId: p.contaId, ...r });
  },

  "ml.ads": async (job) => {
    const { contaId, dia } = job.payload as { contaId: string; dia: string };
    const { conta, token } = await contaComToken(contaId);
    const r = await coletarAds(db(), conta, token, dia);
    log.info("ads coletados", { contaId, dia, ...r });
  },
};

/**
 * Agenda as tarefas recorrentes de uma conta ML. Idempotente: a chave de cada
 * tarefa inclui o dia ou o bloco de tempo, então chamar várias vezes não duplica.
 */
export async function agendarConta(conta: typeof contasCanal.$inferSelect) {
  const agora = new Date();
  const hoje = diaLocal(agora);
  const bloco = `${hoje}b${Math.floor(agora.getUTCHours() / 6)}`;
  /** Bloco de 15 minutos: o frete anda aos poucos até zerar os pendentes. */
  const bloco15 = Math.floor(agora.getTime() / (15 * 60e3));
  const base = { clienteId: conta.clienteId };
  const payload = { contaId: conta.id };

  await enfileirar(db(), {
    ...base,
    tipo: "ml.verificar_token",
    chaveUnica: `ml.verificar_token:${conta.id}:${hoje}`,
    payload,
  });
  await enfileirar(db(), {
    ...base,
    tipo: "ml.carga_inicial",
    chaveUnica: `ml.carga_inicial:${conta.id}:v${VERSAO_CARGA}`,
    payload,
  });
  await enfileirar(db(), {
    ...base,
    tipo: "ml.anuncios",
    chaveUnica: `ml.anuncios:${conta.id}:${bloco}:precos4`, // sufixo força a coleta com o estoque por depósito
    payload,
  });
  await enfileirar(db(), {
    ...base,
    tipo: "ml.reputacao",
    chaveUnica: `ml.reputacao:${conta.id}:${bloco}`,
    payload,
  });
  await enfileirar(db(), {
    ...base,
    tipo: "ml.fretes",
    chaveUnica: `ml.fretes:${conta.id}:${bloco15}`,
    payload,
  });
  // Pedidos novos e pedidos que mudaram (cancelamento, devolução) nas últimas 48 h.
  await enfileirar(db(), {
    ...base,
    tipo: "ml.pedidos",
    chaveUnica: `ml.pedidos:${conta.id}:${bloco}`,
    payload: {
      contaId: conta.id,
      campo: "date_last_updated",
      de: new Date(agora.getTime() - 2 * 864e5).toISOString(),
      ate: agora.toISOString(),
      conferencia: `ml.pedidos.${bloco}`,
    } satisfies PayloadPedidos,
  });
  await enfileirar(db(), {
    ...base,
    tipo: "ml.logisticas",
    chaveUnica: `ml.logisticas:${conta.id}:${bloco15}`,
    payload,
  });
  // A cada 5 minutos: pedidos das últimas 3 h, para o "Hoje" do painel andar durante o dia.
  await enfileirar(db(), {
    ...base,
    tipo: "ml.pedidos",
    chaveUnica: `ml.pedidos:${conta.id}:c${Math.floor(agora.getTime() / (5 * 60e3))}`,
    payload: {
      contaId: conta.id,
      campo: "date_last_updated",
      de: new Date(agora.getTime() - 3 * 3600e3).toISOString(),
      ate: agora.toISOString(),
      conferencia: `ml.pedidos.recentes.${hoje}`,
    } satisfies PayloadPedidos,
  });
  // Ads: hoje (parcial) e os dois dias anteriores (consolidam por volta das 10 h).
  for (const dia of [hoje, somarDias(hoje, -1), somarDias(hoje, -2)]) {
    await enfileirar(db(), {
      ...base,
      tipo: "ml.ads",
      chaveUnica: `ml.ads:${conta.id}:${dia}:${bloco}`,
      payload: { contaId: conta.id, dia },
    });
  }
}

/** Versão da carga inicial da Shopee (subir força recarregar o histórico uma vez). */
const VERSAO_CARGA_SHOPEE = 3; // v3: pago x nunca pago nos cancelados

/**
 * Tarefas da Shopee: carga inicial de 91 dias por data de criação (janelas de 13 dias),
 * pedidos alterados nas últimas 3 h a cada 5 min e nas últimas 48 h a cada 6 h.
 */
export async function agendarContaShopee(conta: typeof contasCanal.$inferSelect) {
  const agora = new Date();
  const hoje = diaLocal(agora);
  const bloco = `${hoje}b${Math.floor(agora.getUTCHours() / 6)}`;
  const bloco15 = Math.floor(agora.getTime() / (15 * 60e3));
  const base = { clienteId: conta.clienteId, tipo: "shopee.pedidos" };

  const v = `v${VERSAO_CARGA_SHOPEE}`;
  for (let fim = 0; fim < DIAS_CARGA_INICIAL; fim += DIAS_POR_JANELA) {
    const ate = new Date(agora.getTime() - fim * 864e5);
    const de = new Date(
      agora.getTime() - Math.min(fim + DIAS_POR_JANELA, DIAS_CARGA_INICIAL) * 864e5,
    );
    await enfileirar(db(), {
      ...base,
      chaveUnica: `shopee.pedidos:${conta.id}:carga:${v}:${fim}`,
      payload: {
        contaId: conta.id,
        campo: "create_time",
        de: de.toISOString(),
        ate: ate.toISOString(),
        conferencia: `shopee.pedidos.carga.${String(fim).padStart(2, "0")}`,
      },
    });
  }
  await enfileirar(db(), {
    ...base,
    chaveUnica: `shopee.pedidos:${conta.id}:c${Math.floor(agora.getTime() / (5 * 60e3))}`,
    payload: {
      contaId: conta.id,
      campo: "update_time",
      de: new Date(agora.getTime() - 3 * 3600e3).toISOString(),
      ate: agora.toISOString(),
      conferencia: `shopee.pedidos.recentes.${hoje}`,
    },
  });
  await enfileirar(db(), {
    ...base,
    chaveUnica: `shopee.pedidos:${conta.id}:${bloco}`,
    payload: {
      contaId: conta.id,
      campo: "update_time",
      de: new Date(agora.getTime() - 2 * 864e5).toISOString(),
      ate: agora.toISOString(),
      conferencia: `shopee.pedidos.${bloco}`,
    },
  });
}
