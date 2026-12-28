import { describe, expect, it } from "vitest";
import {
  calcularDesconto,
  checarPeriodo,
  checarPrecoPromocional,
  fraseDaFaixa,
  type LimitesPromocao,
  lerPorcentagem,
} from "./promocoes";

const semLimite: LimitesPromocao = { minCentavos: null, maxCentavos: null };

describe("calcularDesconto", () => {
  it("chega ao mesmo resultado por %, por R$ e pelo valor final", () => {
    const esperado = { finalCentavos: 1700, valorCentavos: 300, pct: 15 };
    for (const d of [
      calcularDesconto(2000, "pct", 15),
      calcularDesconto(2000, "valor", 300),
      calcularDesconto(2000, "final", 1700),
    ]) {
      expect(d?.finalCentavos).toBe(esperado.finalCentavos);
      expect(d?.valorCentavos).toBe(esperado.valorCentavos);
      expect(d?.pct).toBeCloseTo(esperado.pct);
    }
  });
  it("5% nunca vira menos de 5% por arredondamento", () => {
    for (let cheio = 500; cheio < 6000; cheio += 7) {
      const final = calcularDesconto(cheio, "pct", 5)?.finalCentavos ?? null;
      expect(
        checarPrecoPromocional({
          cheioCentavos: cheio,
          finalCentavos: final,
          limites: semLimite,
          descontoProprio: true,
        }),
      ).toBeNull();
    }
  });
  it("campo vazio não inventa número", () => {
    expect(calcularDesconto(2000, "pct", null)).toBeNull();
    expect(lerPorcentagem("")).toBeNull();
    expect(lerPorcentagem("12,5%")).toBe(12.5);
  });
});

describe("checarPrecoPromocional", () => {
  const checar = (finalCentavos: number | null, limites = semLimite, descontoProprio = true) =>
    checarPrecoPromocional({ cheioCentavos: 2000, finalCentavos, limites, descontoProprio });
  it("diz qual é o valor mínimo e o máximo do ML", () => {
    const limites = { minCentavos: 1500, maxCentavos: 1850 };
    expect(checar(1400, limites)).toBe("O valor mínimo é R$ 15,00. Você colocou R$ 14,00.");
    expect(checar(1890, limites)).toBe("O valor máximo é R$ 18,50. Você colocou R$ 18,90.");
    expect(checar(1700, limites)).toBeNull();
    expect(fraseDaFaixa(limites)).toBe("O ML aceita de R$ 15,00 a R$ 18,50.");
  });
  it("aplica a regra de 5% a 80% só no desconto próprio", () => {
    expect(checar(1950)).toContain("no máximo R$ 19,00");
    expect(checar(400)).toContain("o valor mínimo é R$ 4,01");
    expect(checar(1950, semLimite, false)).toBeNull();
  });
  it("recusa vazio, zero e final maior que o cheio", () => {
    expect(checar(null)).not.toBeNull();
    expect(checar(0)).not.toBeNull();
    expect(checar(2000)).not.toBeNull();
  });
});

describe("checarPeriodo", () => {
  it("aceita até 14 dias contando início e fim", () => {
    expect(checarPeriodo("2026-12-28", "2027-01-10", "2026-12-28")).toBeNull();
    expect(checarPeriodo("2026-12-28", "2027-01-11", "2026-12-28")).toContain("no máximo 14 dias");
  });
  it("recusa passado, invertido e vazio", () => {
    expect(checarPeriodo("2026-12-27", "2026-12-30", "2026-12-28")).toContain("antes de hoje");
    expect(checarPeriodo("2026-12-30", "2026-12-29", "2026-12-28")).toContain("depois do início");
    expect(checarPeriodo("", "2026-12-29", "2026-12-28")).toContain("Preencha");
  });
});
