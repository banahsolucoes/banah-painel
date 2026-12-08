import { camposDoTokenShopee, shGet, trocarCodigo } from "@banah/connector-shopee";
import { contasCanal, db } from "@banah/db";
import { log } from "@banah/shared";
import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { chaveTokens, shopeeApp } from "@/lib/config";
import { exigirAdmin } from "@/lib/sessao";

export const dynamic = "force-dynamic";

function voltar(request: Request, msg: string) {
  const url = new URL("/", request.url);
  url.searchParams.set("msg", msg);
  return Response.redirect(url, 302);
}

/** Retorno da Shopee depois que o lojista autoriza o app: ?code=...&shop_id=... */
export async function GET(request: Request) {
  await exigirAdmin();
  const params = new URL(request.url).searchParams;
  const loja = await cookies();
  const clienteId = loja.get("sh_cliente")?.value;
  loja.delete({ name: "sh_cliente", path: "/api/auth/shopee" });

  const codigo = params.get("code");
  const shopId = Number(params.get("shop_id"));
  if (!codigo || !shopId || !clienteId) {
    return voltar(request, "Conexão com a Shopee expirada ou inválida. Tente de novo.");
  }

  const app = shopeeApp();
  const token = await trocarCodigo(app, codigo, shopId);
  const info = await shGet<{ shop_name?: string }>(
    app,
    token.access_token,
    shopId,
    "/api/v2/shop/get_shop_info",
  );
  const sellerId = String(shopId);
  const nome = info.shop_name ?? sellerId;

  const outro = await db().query.contasCanal.findFirst({
    where: and(eq(contasCanal.canal, "SHOPEE"), eq(contasCanal.sellerId, sellerId)),
  });
  if (outro && outro.clienteId !== clienteId) {
    return voltar(request, `A loja ${nome} já está ligada a outro cliente.`);
  }

  const campos = {
    ...camposDoTokenShopee(token, chaveTokens()),
    apelido: nome,
    status: "ativa" as const,
    ultimoErro: null,
  };
  await db()
    .insert(contasCanal)
    .values({ clienteId, canal: "SHOPEE", sellerId, ...campos })
    .onConflictDoUpdate({
      target: [contasCanal.canal, contasCanal.sellerId],
      set: { ...campos, atualizadoEm: new Date() },
    });

  log.info("conta Shopee conectada", { clienteId, sellerId });
  return voltar(request, `Loja Shopee ${nome} conectada.`);
}
