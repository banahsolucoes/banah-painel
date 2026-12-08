import { obterTokenShopee } from "@banah/connector-shopee";
import { contasCanal, db } from "@banah/db";
import { executarLote } from "@banah/jobs";
import { exigir, log } from "@banah/shared";
import { eq } from "drizzle-orm";
import { chaveTokens, shopeeApp, shopeeConfigurada } from "@/lib/config";
import { agendarConta, handlers } from "@/lib/handlers";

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

  const contas = await db().select().from(contasCanal).where(eq(contasCanal.canal, "MELI"));
  for (const c of contas) {
    if (c.status === "revogada") continue;
    await agendarConta(c);
  }

  // Shopee: só mantém o token vivo (o refresh token vence em 30 dias sem uso).
  if (shopeeConfigurada()) {
    const lojas = await db().select().from(contasCanal).where(eq(contasCanal.canal, "SHOPEE"));
    for (const l of lojas) {
      if (l.status === "revogada") continue;
      try {
        await obterTokenShopee(db(), l.id, shopeeApp(), chaveTokens());
      } catch (e) {
        log.warn("token Shopee não renovado", { contaId: l.id, erro: String(e) });
      }
    }
  }

  const resultado = await executarLote(db(), handlers, { limite: 10, tempoMaxMs: 240_000 });
  log.info("cron tick", resultado);
  return Response.json(resultado);
}
