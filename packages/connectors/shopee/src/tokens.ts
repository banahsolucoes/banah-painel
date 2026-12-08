import { contasCanal, type Db } from "@banah/db";
import { cifrar, decifrar, log } from "@banah/shared";
import { eq, sql } from "drizzle-orm";
import { renovarToken, type ShopeeApp, type ShopeeTokenResposta } from "./oauth";

/** Renova com folga: token que vence em menos de 30 minutos já é renovado. */
const FOLGA_MS = 30 * 60 * 1000;

export function camposDoTokenShopee(t: ShopeeTokenResposta, chave: string) {
  return {
    accessTokenCifrado: cifrar(t.access_token, chave),
    refreshTokenCifrado: cifrar(t.refresh_token, chave),
    expiraEm: new Date(Date.now() + (t.expire_in || 14400) * 1000),
  };
}

/**
 * Access token válido da conta Shopee, renovando se preciso.
 * Mesma trava do ML (FOR UPDATE): duas execuções juntas nunca gastam o mesmo refresh token.
 */
export async function obterTokenShopee(
  db: Db,
  contaId: string,
  app: ShopeeApp,
  chave: string,
): Promise<{ token: string; shopId: number }> {
  const r = await db.transaction(
    async (tx): Promise<{ token: string; shopId: number } | { erro: unknown }> => {
      const linhas = await tx.execute(
        sql`select * from contas_canal where id = ${contaId} for update`,
      );
      const conta = linhas[0] as
        | {
            seller_id: string;
            access_token_cifrado: string;
            refresh_token_cifrado: string;
            expira_em: Date | string;
            status: string;
          }
        | undefined;
      if (!conta) throw new Error(`Conta ${contaId} não encontrada`);
      if (conta.status === "revogada")
        throw new Error(`Conta ${contaId} foi desconectada pelo cliente`);

      const shopId = Number(conta.seller_id);
      const expira = new Date(conta.expira_em).getTime();
      if (expira - Date.now() > FOLGA_MS)
        return { token: decifrar(conta.access_token_cifrado, chave), shopId };

      try {
        const novo = await renovarToken(app, decifrar(conta.refresh_token_cifrado, chave), shopId);
        await tx
          .update(contasCanal)
          .set({
            ...camposDoTokenShopee(novo, chave),
            status: "ativa",
            ultimoErro: null,
            atualizadoEm: new Date(),
          })
          .where(eq(contasCanal.id, contaId));
        log.info("token Shopee renovado", { contaId });
        return { token: novo.access_token, shopId };
      } catch (erro) {
        return { erro };
      }
    },
  );

  if ("token" in r) return r;

  const msg = r.erro instanceof Error ? r.erro.message : String(r.erro);
  await db
    .update(contasCanal)
    .set({ status: "erro", ultimoErro: msg, atualizadoEm: new Date() })
    .where(eq(contasCanal.id, contaId));
  throw r.erro;
}
