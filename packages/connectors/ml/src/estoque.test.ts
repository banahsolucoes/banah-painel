import { afterEach, describe, expect, it, vi } from "vitest";
import { alterarEstoqueProprio } from "./estoque";

type Chamada = { url: string; init: RequestInit };

/** Responde o GET do estoque com os locais dados e os PUTs na ordem de `puts`. */
function simular(locations: unknown[], puts: number[] = [200]) {
  const chamadas: Chamada[] = [];
  let versao = 7;
  let i = 0;
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}) => {
    chamadas.push({ url: String(url), init });
    if (!init.method || init.method === "GET") {
      return new Response(JSON.stringify({ locations }), {
        headers: { "x-version": String(versao++) },
      });
    }
    const status = puts[i++] ?? 200;
    return new Response(status === 200 ? "{}" : '{"message":"conflito"}', { status });
  });
  return chamadas;
}

describe("alterarEstoqueProprio", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("seller_warehouse: manda o depósito com network_node_id e a versão", async () => {
    const c = simular([
      { type: "meli_facility", quantity: 5 },
      { type: "seller_warehouse", quantity: 147, network_node_id: "BRN1", store_id: "749" },
    ]);
    const r = await alterarEstoqueProprio("t", "MLBU1", 0);
    const put = c.find((x) => x.init.method === "PUT") as Chamada;
    expect(put.url).toContain("/user-products/MLBU1/stock/type/seller_warehouse");
    expect(JSON.parse(String(put.init.body))).toEqual({
      locations: [{ network_node_id: "BRN1", store_id: "749", quantity: 0 }],
    });
    expect((put.init.headers as Record<string, string>)["x-version"]).toBe("7");
    expect(r).toEqual({ de: 147, para: 0, tipo: "seller_warehouse" });
  });

  it("selling_address: manda só a quantidade", async () => {
    const c = simular([{ type: "selling_address", quantity: 9 }]);
    await alterarEstoqueProprio("t", "MLBU2", 30);
    const put = c.find((x) => x.init.method === "PUT") as Chamada;
    expect(put.url).toContain("/stock/type/selling_address");
    expect(JSON.parse(String(put.init.body))).toEqual({ quantity: 30 });
  });

  it("em 409 lê a versão de novo e repete", async () => {
    const c = simular(
      [{ type: "seller_warehouse", quantity: 3, network_node_id: "N", store_id: "S" }],
      [409, 200],
    );
    await alterarEstoqueProprio("t", "MLBU3", 0);
    const puts = c.filter((x) => x.init.method === "PUT");
    expect(puts).toHaveLength(2);
    expect((puts[1] as Chamada).init.headers).toMatchObject({ "x-version": "8" });
  });

  it("só Full: recusa em vez de mexer no estoque do ML", async () => {
    simular([{ type: "meli_facility", quantity: 5 }]);
    await expect(alterarEstoqueProprio("t", "MLBU4", 0)).rejects.toThrow("só estoque no Full");
  });
});
