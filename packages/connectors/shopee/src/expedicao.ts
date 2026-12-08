import { shGet } from "./api";
import type { ShopeeApp } from "./oauth";

/** Janela máxima que a Shopee aceita em get_order_list. */
const JANELA_DIAS = 15;
const STATUS_A_ENVIAR = ["READY_TO_SHIP", "PROCESSED"] as const;

type Lista = {
  response?: { order_list?: { order_sn: string }[]; more?: boolean; next_cursor?: string };
};
type Detalhe = {
  response?: {
    order_list?: { order_sn: string; shipping_carrier?: string; fulfillment_flag?: string }[];
  };
};

/**
 * Pedidos da Shopee que o lojista ainda precisa despachar, por canal de envio
 * ("Shopee Express", "Entrega Direta"...). Pedidos do Shopee Full ficam de fora
 * (a Shopee despacha), mas são contados à parte para conferência.
 * Conferido contra o painel "Envio em massa" da Shopee em 08/12/2026.
 */
export async function contarEnviosShopee(
  app: ShopeeApp,
  token: string,
  shopId: number,
): Promise<{ porCanal: Record<string, number>; full: number }> {
  const ate = Math.floor(Date.now() / 1000);
  const de = ate - JANELA_DIAS * 86400 + 60;

  const sns: string[] = [];
  for (const status of STATUS_A_ENVIAR) {
    let cursor = "";
    for (let volta = 0; volta < 50; volta++) {
      const params: Record<string, string | number> = {
        time_range_field: "create_time",
        time_from: de,
        time_to: ate,
        page_size: 100,
        order_status: status,
      };
      if (cursor) params.cursor = cursor;
      const r = (await shGet<Lista>(app, token, shopId, "/api/v2/order/get_order_list", params))
        .response;
      for (const o of r?.order_list ?? []) sns.push(o.order_sn);
      if (!r?.more) break;
      cursor = r.next_cursor ?? "";
    }
  }

  const porCanal: Record<string, number> = {};
  let full = 0;
  for (let i = 0; i < sns.length; i += 50) {
    const r = await shGet<Detalhe>(app, token, shopId, "/api/v2/order/get_order_detail", {
      order_sn_list: sns.slice(i, i + 50).join(","),
      response_optional_fields: "shipping_carrier,fulfillment_flag",
    });
    for (const o of r.response?.order_list ?? []) {
      if ((o.fulfillment_flag ?? "").includes("shopee")) {
        full++;
        continue;
      }
      const canal = o.shipping_carrier || "Sem canal";
      porCanal[canal] = (porCanal[canal] ?? 0) + 1;
    }
  }
  return { porCanal, full };
}
