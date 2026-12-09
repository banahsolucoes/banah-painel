import { db } from "@banah/db";
import { sql } from "drizzle-orm";

export type PedidoConferencia = {
  canal: "MELI" | "SHOPEE";
  orderId: string;
  dia: string;
  status: string;
  logistica: string | null;
  totalCentavos: number;
};

/** Todos os pedidos do mês (por dia da venda), de todos os status, para cruzar com a planilha. */
export async function pedidosDoMes(clienteId: string, mes: string): Promise<PedidoConferencia[]> {
  const de = `${mes}-01`;
  const linhas = (await db().execute(sql`
    select c.canal::text as canal, p.order_id as "orderId", p.dia_venda::text as dia,
      p.status, p.logistica, p.total_centavos::bigint as total
    from pedidos p join contas_canal c on c.id = p.conta_id
    where p.cliente_id = ${clienteId}
      and p.dia_venda >= ${de}::date
      and p.dia_venda < (${de}::date + interval '1 month')
    order by c.canal, p.dia_venda, p.order_id
  `)) as unknown as (Omit<PedidoConferencia, "totalCentavos"> & { total: string })[];
  return linhas.map(({ total, ...l }) => ({ ...l, totalCentavos: Number(total) }));
}

/** Status que a tela de Vendas NÃO conta (nunca pagos). O resto conta, como na planilha. */
export const STATUS_NAO_PAGO = new Set([
  "invalid",
  "confirmed",
  "payment_required",
  "payment_in_process",
  "partially_paid",
]);
