import { log } from "@banah/shared";
import { agoraSegundos, assinar, SHOPEE_HOST, type ShopeeApp } from "./oauth";

export class ShopeeErro extends Error {
  constructor(
    public codigo: string,
    public caminho: string,
    mensagem: string,
  ) {
    super(`Shopee ${codigo} em ${caminho}: ${mensagem.slice(0, 300)}`);
  }
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Única porta de saída para a API de loja da Shopee (leitura).
 * Repete em limite de chamadas e erro do servidor; o resto sobe com a mensagem da Shopee.
 */
export async function shGet<T>(
  app: ShopeeApp,
  accessToken: string,
  shopId: number,
  caminho: string,
  params: Record<string, string | number> = {},
): Promise<T> {
  for (let tentativa = 1; ; tentativa++) {
    const ts = agoraSegundos();
    const u = new URL(caminho, SHOPEE_HOST);
    u.searchParams.set("partner_id", String(app.partnerId));
    u.searchParams.set("timestamp", String(ts));
    u.searchParams.set("access_token", accessToken);
    u.searchParams.set("shop_id", String(shopId));
    u.searchParams.set(
      "sign",
      assinar(app, `${app.partnerId}${caminho}${ts}${accessToken}${shopId}`),
    );
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));

    const res = await fetch(u, { headers: { accept: "application/json" } });
    const texto = await res.text();
    let json: { error?: string; message?: string } & T;
    try {
      json = JSON.parse(texto);
    } catch {
      json = { error: `http_${res.status}`, message: texto } as typeof json;
    }
    if (res.ok && !json.error) return json;

    const erro = String(json.error ?? `http_${res.status}`);
    const repetivel = res.status === 429 || res.status >= 500 || erro.includes("limit");
    if (!repetivel || tentativa >= 4) throw new ShopeeErro(erro, caminho, json.message ?? texto);

    const espera = 1000 * 2 ** tentativa;
    log.warn("Shopee repetindo chamada", { caminho, erro, esperaMs: espera });
    await esperar(espera);
  }
}
