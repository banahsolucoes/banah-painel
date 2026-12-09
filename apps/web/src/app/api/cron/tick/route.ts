import { contasCanal, db } from "@banah/db";
import { executarLote } from "@banah/jobs";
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

  // Uma rodada por vez: se a anterior ainda está rodando, esta sai na hora.
  // Rodadas sobrepostas disputavam as conexões do banco e o limite de chamadas do ML,
  // deixando o painel lento e as rodadas passando de 5 minutos.
  let resultado: unknown = { ocupado: true };
  await db().transaction(async (tx) => {
    const [trava] = (await tx.execute(
      sql`select pg_try_advisory_xact_lock(724001) as ok`,
    )) as unknown as { ok: boolean }[];
    if (!trava?.ok) return;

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

    // Folga grande antes dos 300 s da função: nenhuma tarefa nova começa depois de 2 min.
    resultado = await executarLote(db(), handlers, { limite: 8, tempoMaxMs: 120_000 });
  });
  log.info("cron tick", resultado as Record<string, unknown>);
  return Response.json(resultado);
}
