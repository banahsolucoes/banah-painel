import { createHmac } from "node:crypto";

export const SHOPEE_HOST = "https://partner.shopeemobile.com";

export type ShopeeApp = { partnerId: number; partnerKey: string; redirectUri: string };

export type ShopeeTokenResposta = {
  access_token: string;
  refresh_token: string;
  /** segundos (a Shopee dá 4 horas) */
  expire_in: number;
  error?: string;
  message?: string;
};

/** Assinatura HMAC-SHA256 em hexadecimal, exigida em toda chamada da Open Platform v2. */
export function assinar(app: ShopeeApp, base: string): string {
  return createHmac("sha256", app.partnerKey).update(base).digest("hex");
}

export const agoraSegundos = () => Math.floor(Date.now() / 1000);

/**
 * Link para o lojista autorizar o app. A Shopee volta para redirectUri com
 * ?code=...&shop_id=... (não devolve "state": o cliente vai num cookie).
 */
export function urlDeAutorizacao(app: ShopeeApp): string {
  const caminho = "/api/v2/shop/auth_partner";
  const ts = agoraSegundos();
  const u = new URL(caminho, SHOPEE_HOST);
  u.searchParams.set("partner_id", String(app.partnerId));
  u.searchParams.set("timestamp", String(ts));
  u.searchParams.set("sign", assinar(app, `${app.partnerId}${caminho}${ts}`));
  u.searchParams.set("redirect", app.redirectUri);
  return u.toString();
}

async function pedirToken(
  app: ShopeeApp,
  caminho: string,
  corpo: Record<string, string | number>,
): Promise<ShopeeTokenResposta> {
  const ts = agoraSegundos();
  const u = new URL(caminho, SHOPEE_HOST);
  u.searchParams.set("partner_id", String(app.partnerId));
  u.searchParams.set("timestamp", String(ts));
  u.searchParams.set("sign", assinar(app, `${app.partnerId}${caminho}${ts}`));
  const res = await fetch(u, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...corpo, partner_id: app.partnerId }),
  });
  const json = (await res.json()) as ShopeeTokenResposta;
  if (!res.ok || json.error) {
    throw new Error(
      `Shopee ${caminho} ${res.status}: ${json.error ?? ""} ${json.message ?? ""}`.trim(),
    );
  }
  return json;
}

export function trocarCodigo(app: ShopeeApp, codigo: string, shopId: number) {
  return pedirToken(app, "/api/v2/auth/token/get", { code: codigo, shop_id: shopId });
}

/** O refresh token vale 30 dias e é trocado a cada renovação: a resposta traz um novo. */
export function renovarToken(app: ShopeeApp, refreshToken: string, shopId: number) {
  return pedirToken(app, "/api/v2/auth/access_token/get", {
    refresh_token: refreshToken,
    shop_id: shopId,
  });
}
