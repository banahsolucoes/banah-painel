import { describe, expect, it } from "vitest";
import { montarMensagem, qtd } from "./mensagem-expedicao";

describe("mensagem de expedição", () => {
  it("formata quantidade com dois dígitos e singular", () => {
    expect(qtd(6)).toBe("*06* pedidos");
    expect(qtd(1)).toBe("*01* pedido");
    expect(qtd(0)).toBe("*00* pedidos");
    expect(qtd(34)).toBe("*34* pedidos");
  });

  it("monta ML e Shopee no padrão do grupo, com canal extra em linha própria", () => {
    const m = montarMensagem({
      ml: { flex: 10, agencia: 34, atrasados: 14 },
      shopee: { porCanal: { "Shopee Express": 12, "Retirada pelo Comprador": 2 }, full: 9 },
      erros: [],
    });
    expect(m).toContain(
      "🟡 *Mercado Livre*\n⚡ *10* pedidos - _Flex_\n🏪 *34* pedidos - _Envios Agência_",
    );
    expect(m).toContain("🚚 *12* pedidos - _XPress_\n📍 *00* pedidos - _Entrega Direta_");
    expect(m).toContain("📦 *02* pedidos - _Retirada pelo Comprador_");
    expect(m.endsWith("*Excelente dia a todos!!!* 👊🏻")).toBe(true);
  });

  it("sem Shopee conectada, mostra só o Mercado Livre", () => {
    const m = montarMensagem({
      ml: { flex: 0, agencia: 3, atrasados: 0 },
      shopee: null,
      erros: [],
    });
    expect(m).not.toContain("Shopee");
  });
});
