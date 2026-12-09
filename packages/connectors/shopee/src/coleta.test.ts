import { describe, expect, it } from "vitest";
import { statusDoPainel, totalDoPedido } from "./coleta";

describe("coleta Shopee", () => {
  it("cancelado depois de pago é venda; nunca pago fica fora", () => {
    expect(statusDoPainel("CANCELLED", true)).toBe("cancelled");
    expect(statusDoPainel("IN_CANCEL", true)).toBe("cancelled");
    expect(statusDoPainel("CANCELLED", false)).toBe("invalid");
    expect(statusDoPainel("UNPAID")).toBe("invalid");
    expect(statusDoPainel("READY_TO_SHIP")).toBe("ready_to_ship");
    expect(statusDoPainel("COMPLETED")).toBe("completed");
  });

  it("valor do pedido soma itens pelo preço com desconto, em centavos", () => {
    expect(
      totalDoPedido({
        order_sn: "X",
        order_status: "READY_TO_SHIP",
        create_time: 0,
        item_list: [
          { item_id: 1, model_quantity_purchased: 2, model_discounted_price: 19.9 },
          { item_id: 2, model_quantity_purchased: 1, model_discounted_price: 35.5 },
        ],
      }),
    ).toBe(7530);
  });
});

describe("campos pedidos à Shopee", () => {
  it("o detalhe do pedido pede o pay_time (sem ele todo cancelado vira nunca pago)", async () => {
    const { readFileSync } = await import("node:fs");
    const fonte = readFileSync(new URL("./coleta.ts", import.meta.url), "utf8");
    expect(fonte).toMatch(/response_optional_fields: "[^"]*pay_time/);
  });
});
