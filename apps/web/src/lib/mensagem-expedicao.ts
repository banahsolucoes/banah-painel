import type { NumerosExpedicao } from "./expedicao";

/** "*06* pedidos" / "*01* pedido" (negrito do WhatsApp). */
export function qtd(n: number): string {
  return `*${String(n).padStart(2, "0")}* ${n === 1 ? "pedido" : "pedidos"}`;
}

const NOME_CANAL_SHOPEE: Record<string, string> = {
  "Shopee Express": "XPress",
  "Entrega Direta": "Entrega Direta",
};

/** Mensagem no padrão do grupo da operação, pronta para colar no WhatsApp. */
export function montarMensagem(n: NumerosExpedicao): string {
  const L = ["Bom dia, equipe! ☀️", "📦 Os envios de hoje são *até o momento*:"];

  if (n.ml) {
    L.push("", "🟡 *Mercado Livre*");
    L.push(`⚡ ${qtd(n.ml.flex)} - _Flex_`);
    L.push(`🏪 ${qtd(n.ml.agencia)} - _Envios Agência_`);
  }

  if (n.shopee) {
    const pc = n.shopee.porCanal;
    L.push("", "🟠 *Shopee*");
    L.push(`🚚 ${qtd(pc["Shopee Express"] ?? 0)} - _XPress_`);
    L.push(`📍 ${qtd(pc["Entrega Direta"] ?? 0)} - _Entrega Direta_`);
    for (const [canal, q] of Object.entries(pc)) {
      if (canal in NOME_CANAL_SHOPEE) continue;
      L.push(`📦 ${qtd(q)} - _${canal}_`);
    }
  }

  L.push("", "Aparecendo novos pedidos durante o dia, aviso vocês.");
  L.push("*Excelente dia a todos!!!* 👊🏻");
  return L.join("\n");
}
