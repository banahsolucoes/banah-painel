import { contasCanal, db } from "@banah/db";
import { executarLote, pegarTrava, soltarTrava } from "@banah/jobs";
import { exigir, log } from "@banah/shared";
import { eq, sql } from "drizzle-orm";
import { shopeeConfigurada } from "@/lib/config";
import { agendarConta, agendarContaShopee, handlers } from "@/lib/handlers";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Chamado pelo agendador (Vercel Cron em produção, GitHub no staging).
 * 1) agenda as tarefas recorrentes de cada conta (idempotente);
 * 2) executa um lote da fila.
 */
export async function GET(request: Request) {
  if (request.headers.get("authorization") !== `Bearer ${exigir("CRON_SECRET")}`) {
    return new Response("não autorizado", { status: 401 });
  }

  // Uma rodada por vez, com trava de prazo (4 min): se a rodada morrer, a trava vence
  // sozinha. A trava antiga (advisory lock) prendia na conexão e parava a coleta.
  const dono = crypto.randomUUID();
  if (!(await pegarTrava(db(), "cron.tick", dono, 240_000))) {
    return Response.json({ ocupado: true });
  }
  try {
    await encerrarTransacoesPresas();

    const contas = await db().select().from(contasCanal).where(eq(contasCanal.canal, "MELI"));
    for (const c of contas) {
      if (c.status === "revogada") continue;
      await agendarConta(c);
    }

    // Shopee: coleta de pedidos (as tarefas também mantêm o token vivo).
    if (shopeeConfigurada()) {
      const lojas = await db().select().from(contasCanal).where(eq(contasCanal.canal, "SHOPEE"));
      for (const l of lojas) {
        if (l.status === "revogada") continue;
        await agendarContaShopee(l);
      }
    }

    // Pedidos recentes passam na frente das cargas de histórico. Nenhuma tarefa nova
    // começa depois de 2 min, e nenhuma tarefa pode passar de 90 s.
    const resultado = await executarLote(db(), handlers, {
      limite: 8,
      tempoMaxMs: 120_000,
      tempoTarefaMs: 90_000,
      prioridade: ["ml.pedidos:%:q%", "shopee.pedidos:%:q%", "ml.pedidos:%", "shopee.pedidos:%"],
    });
    log.info("cron tick", resultado);
    return Response.json(resultado);
  } finally {
    await soltarTrava(db(), "cron.tick", dono);
  }
}

/** Fecha transações do app paradas há mais de 10 min (sobra de rodada cortada no meio). */
async function encerrarTransacoesPresas() {
  try {
    await db().execute(sql`
      select pg_terminate_backend(pid) from pg_stat_activity
      where datname = current_database() and pid <> pg_backend_pid()
        and state like 'idle in transaction%'
        and xact_start < now() - interval '10 minutes'
    `);
  } catch (e) {
    log.warn("não foi possível encerrar transações presas", { erro: String(e) });
  }
}
