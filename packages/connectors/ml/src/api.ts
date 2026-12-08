import { mlGet, mlPaginar } from "./http";

/** Formato que o /orders/search aceita: 2026-10-01T00:00:00.000-00:00 */
export function dataMl(d: Date): string {
  return d.toISOString().replace("Z", "-00:00");
}

export type MlItem = {
  id: string;
  title: string;
  price: number;
  /** Preço cheio quando o anúncio está com desconto. */
  original_price?: number | null;
  available_quantity: number;
  status: string;
  catalog_listing?: boolean;
  catalog_product_id?: string | null;
  permalink?: string;
  thumbnail?: string;
  date_created?: string;
  seller_custom_field?: string | null;
  attributes?: { id: string; value_name?: string | null }[];
  shipping?: { logistic_type?: string | null; free_shipping?: boolean | null };
  /** gold_special = Clássico, gold_pro = Premium. */
  listing_type_id?: string | null;
  category_id?: string | null;
  /** Produto do vendedor: o estoque real (por depósito) fica nele, não no anúncio. */
  user_product_id?: string | null;
  variations?: { id: number; available_quantity?: number; user_product_id?: string | null }[];
};

export type MlEstoqueLocal = { type: string; quantity: number };

/**
 * Estoque do produto por local (multi-origem). O available_quantity do anúncio pode
 * ficar defasado quando o vendedor usa estoque por depósito.
 */
export async function buscarEstoqueProduto(token: string, userProductId: string) {
  const r = await mlGet<{ locations?: MlEstoqueLocal[] }>(
    token,
    `/user-products/${userProductId}/stock`,
  );
  return r.locations ?? [];
}

/** meli_facility = Full; selling_address e seller_warehouse = estoque próprio. */
export const localDoTipoEstoque = (tipo: string) =>
  tipo === "meli_facility" ? "FULL_ML" : "PROPRIO";

/** Ids de produto do anúncio (o do item ou os das variações), sem repetir. */
export function produtosDoItem(item: MlItem): string[] {
  const ids = [
    item.user_product_id,
    ...(item.variations ?? []).map((v) => v.user_product_id),
  ].filter((x): x is string => Boolean(x));
  return [...new Set(ids)];
}

export type MlPedido = {
  id: number;
  pack_id?: number | null;
  status: string;
  total_amount: number;
  date_created: string;
  last_updated?: string;
  shipping?: { id?: number | null } | null;
  order_items: {
    item: { id: string; title?: string; seller_sku?: string | null; variation_id?: number | null };
    quantity: number;
    unit_price: number;
    /** Tarifa de venda por unidade. */
    sale_fee?: number | null;
  }[];
};

/**
 * Todos os IDs de anúncio do vendedor (ativos, pausados e fechados recentes).
 * Usa search_type=scan, que não tem o teto de 1.000 resultados da paginação comum,
 * e confere a contagem final contra o total informado pela API.
 */
export async function listarIdsAnuncios(token: string, sellerId: string) {
  const ids: string[] = [];
  let scrollId: string | undefined;
  let total = 0;
  for (;;) {
    const params: Record<string, string | number> = { search_type: "scan", limit: 100 };
    if (scrollId) params.scroll_id = scrollId;
    const p = await mlGet<{ results: string[]; scroll_id?: string; paging: { total: number } }>(
      token,
      `/users/${sellerId}/items/search`,
      params,
    );
    total = p.paging.total;
    if (p.results.length === 0) break;
    ids.push(...p.results);
    scrollId = p.scroll_id;
    if (!scrollId || ids.length >= total) break;
  }
  const unicos = [...new Set(ids)];
  if (unicos.length !== total) {
    throw new Error(`Lista de anúncios incompleta: ${unicos.length} de ${total}`);
  }
  return unicos;
}

/** Detalhes em lotes de 20 (limite do multiget do ML). Item que voltar com erro derruba a coleta. */
export async function buscarAnuncios(token: string, ids: string[]): Promise<MlItem[]> {
  const itens: MlItem[] = [];
  for (let i = 0; i < ids.length; i += 20) {
    const lote = ids.slice(i, i + 20);
    const resp = await mlGet<{ code: number; body: MlItem }[]>(token, "/items", {
      ids: lote.join(","),
    });
    for (const r of resp) {
      if (r.code !== 200) throw new Error(`Anúncio ${r.body?.id ?? "?"} respondeu ${r.code}`);
      itens.push(r.body);
    }
  }
  return itens;
}

export type MlPrecoVenda = {
  amount: number;
  /** Preço cheio, presente só quando há promoção (é o valor riscado). */
  regular_amount?: number | null;
  metadata?: { promotion_type?: string | null; promotion_id?: string | null } | null;
};

/** Preço que o comprador vê no marketplace, e o cheio quando há promoção. */
export function buscarPrecoVenda(token: string, itemId: string) {
  return mlGet<MlPrecoVenda>(token, `/items/${itemId}/sale_price`, {
    context: "channel_marketplace",
  });
}

export type MlTarifa = {
  sale_fee_amount?: number;
  sale_fee_details?: { percentage_fee?: number; fixed_fee?: number } | null;
};

/** Tarifa de venda oficial do ML para um preço, tipo de anúncio e categoria. */
export async function buscarTarifa(
  token: string,
  p: { preco: number; tipo: string; categoria: string; logistica?: string | null },
) {
  const params: Record<string, string | number> = {
    price: p.preco,
    listing_type_id: p.tipo,
    category_id: p.categoria,
    currency_id: "BRL",
  };
  if (p.logistica) params.logistic_type = p.logistica;
  const r = await mlGet<MlTarifa | MlTarifa[]>(token, "/sites/MLB/listing_prices", params);
  return Array.isArray(r) ? (r[0] ?? {}) : r;
}

/** Quanto o vendedor paga pelo frete grátis deste anúncio (custo de tabela). */
export async function buscarFreteGratis(token: string, sellerId: string, itemId: string) {
  const r = await mlGet<{
    list_cost?: number;
    coverage?: { all_country?: { list_cost?: number } };
  }>(token, `/users/${sellerId}/shipping_options/free`, { item_id: itemId });
  return r.coverage?.all_country?.list_cost ?? r.list_cost ?? null;
}

export function skuDoItem(item: MlItem): string | null {
  return (
    item.seller_custom_field ||
    item.attributes?.find((a) => a.id === "SELLER_SKU")?.value_name ||
    null
  );
}

/**
 * Pedidos de uma janela, filtrando por criação ou por última atualização.
 * Janelas curtas (até ~15 dias) mantêm cada busca bem abaixo dos limites da API.
 */
export function buscarPedidos(
  token: string,
  sellerId: string,
  janela: { campo: "date_created" | "date_last_updated"; de: Date; ate: Date },
) {
  return mlPaginar<MlPedido>(token, "/orders/search", {
    seller: sellerId,
    [`order.${janela.campo}.from`]: dataMl(janela.de),
    [`order.${janela.campo}.to`]: dataMl(janela.ate),
    sort: "date_asc",
  });
}

// ── Fase 2: frete, reputação e Product Ads ──────────────────────────────

/** Quanto o vendedor paga de frete neste envio (soma dos "senders" do próprio vendedor). */
export async function custoFreteVendedor(token: string, shippingId: string, sellerId: string) {
  const r = await mlGet<{ senders?: { user_id?: number; cost?: number }[] }>(
    token,
    `/shipments/${shippingId}/costs`,
  );
  return (r.senders ?? [])
    .filter((s) => !s.user_id || String(s.user_id) === sellerId)
    .reduce((t, s) => t + (s.cost ?? 0), 0);
}

/** Modalidade real do envio (fulfillment, xd_drop_off, self_service, cross_docking...). */
export async function logisticaDoEnvio(token: string, shippingId: string) {
  const r = await mlGet<{ logistic_type?: string | null }>(token, `/shipments/${shippingId}`);
  return r.logistic_type ?? "desconhecida";
}

export type MlReputacao = {
  level_id?: string | null;
  power_seller_status?: string | null;
  transactions?: { ratings?: { positive?: number } };
  metrics?: {
    sales?: { completed?: number };
    claims?: { rate?: number };
    delayed_handling_time?: { rate?: number };
    cancellations?: { rate?: number };
  };
};

export async function buscarReputacao(token: string, sellerId: string) {
  const u = await mlGet<{ seller_reputation?: MlReputacao }>(token, `/users/${sellerId}`);
  return u.seller_reputation ?? {};
}

/** Id do anunciante de Product Ads da conta. null = conta sem Product Ads. */
export async function buscarAnunciante(token: string): Promise<string | null> {
  const r = await mlGet<{ advertisers?: { advertiser_id: number; site_id?: string }[] }>(
    token,
    "/advertising/advertisers",
    { product_id: "PADS" },
    { "Api-Version": "1" },
  );
  const a = r.advertisers?.find((x) => !x.site_id || x.site_id === "MLB") ?? r.advertisers?.[0];
  return a ? String(a.advertiser_id) : null;
}

export type MlAdsMetricas = {
  item_id: string;
  metrics?: {
    clicks?: number;
    prints?: number;
    cost?: number;
    total_amount?: number;
    units_quantity?: number;
  };
};

/**
 * Métricas de todos os anúncios do anunciante num dia. O filtro por campanha não
 * funciona na API, então vêm todos os anúncios; o agrupamento é feito no banco.
 * As métricas do dia só consolidam por volta das 10h do dia seguinte.
 */
export async function buscarMetricasAds(token: string, advertiserId: string, dia: string) {
  const itens: MlAdsMetricas[] = [];
  let total = 0;
  for (let offset = 0; ; offset += 100) {
    const p = await mlGet<{ results: MlAdsMetricas[]; paging: { total: number } }>(
      token,
      `/advertising/MLB/advertisers/${advertiserId}/product_ads/ads/search`,
      {
        limit: 100,
        offset,
        date_from: dia,
        date_to: dia,
        metrics: "clicks,prints,cost,cpc,acos,roas,units_quantity,total_amount,direct_amount",
      },
      { "Api-Version": "2" },
    );
    total = p.paging.total;
    itens.push(...p.results);
    if (p.results.length === 0 || itens.length >= total) break;
  }
  if (itens.length !== total)
    throw new Error(`Ads incompleto em ${dia}: ${itens.length} de ${total}`);
  return itens;
}
