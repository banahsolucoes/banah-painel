import { diaLocal, somarDias } from "@banah/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aplicarLinha, type PedidoMassa, PROPRIO } from "./promocoes-massa";

/** Mercado Livre de mentira, com um anúncio de R$ 20,00. */
function mlFalso(
  inicial: {
    status?: string;
    cheio?: number;
    proprio?: { price: number; fim: string };
    deal?: string;
  } = {},
  recusar: (metodo: string, corpo: Record<string, unknown>) => string | null = () => null,
) {
  let cheio = inicial.cheio ?? 20;
  let proprio = inicial.proprio;
  const escritas: { metodo: string; caminho: string; corpo: Record<string, unknown> }[] = [];
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
  vi.stubGlobal("fetch", async (u: string | URL, init: RequestInit = {}) => {
    const { pathname } = new URL(String(u));
    const metodo = init.method ?? "GET";
    if (metodo === "GET") {
      if (pathname.endsWith("/sale_price"))
        return json({ amount: proprio?.price ?? cheio, regular_amount: proprio ? cheio : null });
      if (pathname.startsWith("/seller-promotions"))
        return json([
          proprio
            ? {
                type: "PRICE_DISCOUNT",
                status: "started",
                price: proprio.price,
                original_price: cheio,
                start_date: "2026-01-01T00:00:00",
                finish_date: `${proprio.fim}T23:59:59`,
              }
            : {
                type: "PRICE_DISCOUNT",
                status: "candidate",
                price: 0,
                original_price: cheio,
                min_discounted_price: cheio * 0.6,
                max_discounted_price: cheio * 0.95,
              },
          ...(inicial.deal
            ? [
                {
                  id: "P1",
                  type: "DEAL",
                  status: inicial.deal,
                  name: "Verão",
                  price: 0,
                  original_price: cheio,
                  min_discounted_price: 10,
                  max_discounted_price: 18,
                },
              ]
            : []),
        ]);
      return json({ id: "MLB1", price: cheio, status: inicial.status ?? "active" });
    }
    const corpo = init.body ? JSON.parse(String(init.body)) : {};
    escritas.push({ metodo, caminho: pathname, corpo });
    const motivo = recusar(metodo, corpo);
    if (motivo) return json({ message: motivo }, 400);
    if (metodo === "DELETE") proprio = undefined;
    if (metodo === "PUT" && pathname.startsWith("/items/")) cheio = corpo.price;
    return json({});
  });
  return escritas;
}

const hoje = diaLocal();
const pedido = (m: Partial<PedidoMassa> = {}): PedidoMassa => ({
  itemId: "MLB1",
  destino: PROPRIO,
  cheioVistoCentavos: 2000,
  cheioNovoCentavos: null,
  finalCentavos: 1700,
  inicio: hoje,
  fim: somarDias(hoje, 6),
  confirmado: false,
  ...m,
});

describe("aplicarLinha", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("cria o desconto próprio com o valor final", async () => {
    const e = mlFalso();
    const r = await aplicarLinha("t", pedido(), 0);
    expect(r.ok).toBe(true);
    expect(e).toHaveLength(1);
    expect(e[0]?.corpo).toMatchObject({ promotion_type: "PRICE_DISCOUNT", deal_price: 17 });
  });

  it("abaixo do mínimo: diz o valor e não envia nada", async () => {
    const e = mlFalso();
    const r = await aplicarLinha("t", pedido({ finalCentavos: 1100 }), 0);
    expect(r.ok).toBe(false);
    expect(r.mensagem).toContain("O valor mínimo é R$ 12,00");
    expect(r.descricao).toBeNull();
    expect(e).toHaveLength(0);
  });

  it("anúncio pausado: não troca nem o preço cheio", async () => {
    const e = mlFalso({ status: "paused" });
    const r = await aplicarLinha("t", pedido({ cheioNovoCentavos: 4000, confirmado: true }), 0);
    expect(r.mensagem).toContain("pausado");
    expect(r.precoAlterado).toBeNull();
    expect(e).toHaveLength(0);
  });

  it("não envia se o preço cheio mudou no ML desde que a tela abriu", async () => {
    const e = mlFalso({ cheio: 25 });
    const r = await aplicarLinha("t", pedido(), 0);
    expect(r.mensagem).toContain("agora é");
    expect(e).toHaveLength(0);
  });

  it("troca o preço cheio antes de criar a promoção", async () => {
    const e = mlFalso();
    const r = await aplicarLinha("t", pedido({ cheioNovoCentavos: 2400, finalCentavos: 2000 }), 0);
    expect(r.ok).toBe(true);
    expect(r.precoAlterado).toEqual({ de: 2000, para: 2400 });
    expect(e.map((x) => x.metodo)).toEqual(["PUT", "POST"]);
  });

  it("mudança grande de preço cheio exige confirmação", async () => {
    const e = mlFalso();
    const r = await aplicarLinha("t", pedido({ cheioNovoCentavos: 5000, finalCentavos: 4000 }), 0);
    expect(r.ok).toBe(false);
    expect(e).toHaveLength(0);
  });

  it("promoção recusada depois do preço: avisa que o preço cheio já mudou", async () => {
    mlFalso({}, (m) => (m === "POST" ? "The discounted price is not credible." : null));
    const r = await aplicarLinha("t", pedido({ cheioNovoCentavos: 2400, finalCentavos: 2000 }), 0);
    expect(r.ok).toBe(false);
    expect(r.mensagem).toContain("crível");
    expect(r.mensagem).toContain("O ML aceita de");
    expect(r.mensagem).toContain("O preço cheio já foi alterado");
    expect(r.precoAlterado).not.toBeNull();
  });

  it("só substitui desconto existente com confirmação", async () => {
    const proprio = { price: 18, fim: somarDias(hoje, 3) };
    const e1 = mlFalso({ proprio });
    expect((await aplicarLinha("t", pedido(), 0)).mensagem).toContain("Confirme");
    expect(e1).toHaveLength(0);
    const e2 = mlFalso({ proprio });
    expect((await aplicarLinha("t", pedido({ confirmado: true }), 0)).ok).toBe(true);
    expect(e2.map((x) => x.metodo)).toEqual(["DELETE", "POST"]);
  });

  it("novo desconto recusado: devolve o antigo", async () => {
    const fim = somarDias(hoje, 3);
    const e = mlFalso({ proprio: { price: 18, fim } }, (_m, c) =>
      c.deal_price === 17 ? "Algo novo" : null,
    );
    const r = await aplicarLinha("t", pedido({ confirmado: true }), 0);
    expect(r.ok).toBe(false);
    expect(r.mensagem).toContain("foi mantido");
    expect(e.at(-1)?.corpo).toMatchObject({ deal_price: 18, finish_date: `${fim}T23:59:59` });
  });

  it("campanha: entra se for convite, troca o preço se já participa", async () => {
    const e1 = mlFalso({ deal: "candidate" });
    await aplicarLinha("t", pedido({ destino: "DEAL:P1" }), 0);
    expect(e1[0]?.metodo).toBe("POST");
    const e2 = mlFalso({ deal: "started" });
    await aplicarLinha("t", pedido({ destino: "DEAL:P1" }), 0);
    expect(e2[0]?.metodo).toBe("PUT");
    expect(e2[0]?.corpo).toEqual({ promotion_id: "P1", promotion_type: "DEAL", deal_price: 17 });
  });
});
