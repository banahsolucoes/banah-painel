import { MlErro, mlEnviar, mlGet } from "./http";
import { ML_API } from "./oauth";

export type MlItemEstoque = {
  id: string;
  status: string;
  available_quantity: number;
  user_product_id?: string | null;
  shipping?: { logistic_type?: string | null };
  variations?: { id: number; available_quantity?: number; user_product_id?: string | null }[];
};

export function buscarItemEstoque(token: string, itemId: string) {
  return mlGet<MlItemEstoque>(token, `/items/${itemId}`, {
    attributes: "id,status,available_quantity,user_product_id,shipping,variations",
  });
}

export type MlLocalEstoque = {
  type: string;
  quantity: number;
  network_node_id?: string;
  store_id?: string;
};

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Estoque por local + a versão (header x-version), exigida em toda escrita de estoque. */
async function lerEstoqueComVersao(token: string, userProductId: string) {
  const caminho = `/user-products/${userProductId}/stock`;
  const res = await fetch(`${ML_API}${caminho}`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
  });
  const texto = await res.text();
  if (!res.ok) throw new MlErro(res.status, caminho, texto);
  const j = JSON.parse(texto) as { locations?: MlLocalEstoque[] };
  return { locais: j.locations ?? [], versao: res.headers.get("x-version") ?? "" };
}

export type ResultadoEstoque = { de: number; para: number; tipo: string };

/**
 * Troca o estoque PRÓPRIO (depósito do vendedor) de um produto. O Full (meli_facility)
 * não pode ser alterado pela API e fica como está.
 * - seller_warehouse (estoque por depósito): manda o depósito com network_node_id e store_id;
 * - selling_address (Full + Flex): manda só a quantidade.
 * Em 409 (versão desatualizada) lê de novo e repete.
 */
export async function alterarEstoqueProprio(
  token: string,
  userProductId: string,
  quantidade: number,
): Promise<ResultadoEstoque> {
  for (let tentativa = 1; ; tentativa++) {
    const { locais, versao } = await lerEstoqueComVersao(token, userProductId);
    const proprios = locais.filter((l) => l.type !== "meli_facility");
    if (proprios.length === 0) {
      throw new Error("Este produto não tem depósito próprio no ML, só estoque no Full.");
    }
    if (proprios.length > 1) {
      throw new Error("Este produto tem mais de um depósito próprio. Ajuste pelo Mercado Livre.");
    }
    const local = proprios[0] as MlLocalEstoque;
    const caminho = `/user-products/${userProductId}/stock/type/${local.type}`;
    const corpo =
      local.type === "seller_warehouse"
        ? {
            locations: [
              {
                network_node_id: local.network_node_id,
                store_id: local.store_id,
                quantity: quantidade,
              },
            ],
          }
        : { quantity: quantidade };
    const res = await fetch(`${ML_API}${caminho}`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        "content-type": "application/json",
        "x-version": versao,
      },
      body: JSON.stringify(corpo),
    });
    const texto = await res.text();
    if (res.ok) return { de: local.quantity ?? 0, para: quantidade, tipo: local.type };
    const repetivel = res.status === 409 || res.status === 429 || res.status >= 500;
    if (!repetivel || tentativa >= 3) throw new MlErro(res.status, caminho, texto);
    if (res.status !== 409) await esperar(1000 * 2 ** tentativa);
  }
}

/** Conta sem estoque por depósito: o estoque fica no próprio anúncio. */
export function alterarEstoqueAnuncio(token: string, itemId: string, quantidade: number) {
  return mlEnviar(token, "PUT", `/items/${itemId}`, { available_quantity: quantidade });
}
