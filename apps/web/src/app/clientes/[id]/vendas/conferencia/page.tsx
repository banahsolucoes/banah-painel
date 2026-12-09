import { notFound, redirect } from "next/navigation";
import { Navegacao } from "@/app/clientes/[id]/navegacao";
import { pedidosDoMes, STATUS_NAO_PAGO } from "@/lib/conferencia";
import { sessaoAtual } from "@/lib/sessao";

export const dynamic = "force-dynamic";

const reais = (c: number) =>
  (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/R\$\s/u, "R$");

function mesValido(m: string | undefined) {
  if (m && /^\d{4}-\d{2}$/.test(m)) return m;
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

/** Conferência com a planilha de vendas: total e pedidos por plataforma e status, e CSV. */
export default async function Conferencia({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ mes?: string }>;
}) {
  const sessao = await sessaoAtual();
  if (!sessao) redirect("/login");
  if (sessao.papel !== "admin") notFound();
  const { id } = await params;
  const mes = mesValido((await searchParams).mes);
  const pedidos = await pedidosDoMes(id, mes);

  const grupos = new Map<string, { pedidos: number; total: number }>();
  const porCanal = new Map<string, { pedidos: number; total: number }>();
  for (const p of pedidos) {
    const k = `${p.canal}|${p.status}`;
    const g = grupos.get(k) ?? { pedidos: 0, total: 0 };
    g.pedidos++;
    g.total += p.totalCentavos;
    grupos.set(k, g);
    if (!STATUS_NAO_PAGO.has(p.status)) {
      const c = porCanal.get(p.canal) ?? { pedidos: 0, total: 0 };
      c.pedidos++;
      c.total += p.totalCentavos;
      porCanal.set(p.canal, c);
    }
  }

  return (
    <main>
      <Navegacao clienteId={id} nome="" atual="vendas" />
      <h1>Conferência com a planilha · {mes.split("-").reverse().join("/")}</h1>
      <form className="linha" style={{ justifyContent: "flex-start", gap: 8 }}>
        <input type="month" name="mes" defaultValue={mes} />
        <button type="submit">Ver mês</button>
        <a className="botao secundario" href={`/clientes/${id}/vendas/conferencia/csv?mes=${mes}`}>
          Baixar lista de pedidos (CSV)
        </a>
      </form>

      <section className="secao">
        <h2>Contado como vendido (pedidos pagos, igual à planilha)</h2>
        <table>
          <thead>
            <tr>
              <th>Plataforma</th>
              <th>Pedidos</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {[...porCanal].map(([canal, v]) => (
              <tr key={canal}>
                <td>{canal === "MELI" ? "Mercado Livre" : "Shopee"}</td>
                <td>{v.pedidos}</td>
                <td>{reais(v.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="secao">
        <h2>Por status (todos os pedidos do mês no banco)</h2>
        <table>
          <thead>
            <tr>
              <th>Plataforma</th>
              <th>Status</th>
              <th>Conta como venda?</th>
              <th>Pedidos</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {[...grupos].map(([k, v]) => {
              const [canal, status] = k.split("|") as [string, string];
              return (
                <tr key={k}>
                  <td>{canal === "MELI" ? "Mercado Livre" : "Shopee"}</td>
                  <td>{status}</td>
                  <td>{STATUS_NAO_PAGO.has(status) ? "não (nunca pago)" : "sim"}</td>
                  <td>{v.pedidos}</td>
                  <td>{reais(v.total)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </main>
  );
}
