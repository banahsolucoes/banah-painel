import type { MlApp } from "@banah/connector-ml";
import type { ShopeeApp } from "@banah/connector-shopee";
import { exigir, opcional } from "@banah/shared";

export function mlApp(): MlApp {
  return {
    clientId: exigir("ML_CLIENT_ID"),
    clientSecret: exigir("ML_CLIENT_SECRET"),
    redirectUri: exigir("ML_REDIRECT_URI"),
  };
}

export function chaveTokens(): string {
  return exigir("TOKEN_ENCRYPTION_KEY");
}

export function shopeeApp(): ShopeeApp {
  return {
    partnerId: Number(exigir("SHOPEE_PARTNER_ID")),
    partnerKey: exigir("SHOPEE_PARTNER_KEY"),
    redirectUri: exigir("SHOPEE_REDIRECT_URI"),
  };
}

/** A Shopee é opcional: sem as variáveis, o painel funciona só com o ML. */
export function shopeeConfigurada(): boolean {
  return Boolean(opcional("SHOPEE_PARTNER_ID") && opcional("SHOPEE_PARTNER_KEY"));
}
