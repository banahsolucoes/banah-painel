import { pedidosDoMes, STATUS_NAO_PAGO } from "@/lib/conferencia";
import { sessaoAtual } from "@/lib/sessao";

export const dynamic = "force-dynamic";

/** CSV com todos os pedidos do mês, para cruzar pedido a pedido com a planilha. Só admin. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const sessao = await sessaoAtual();
  if (!sessao || sessao.papel !== "admin") return new Response("sem acesso", { status: 403 });
  const { id } = await params;
  const mes = new URL(request.url).searchParams.get("mes") ?? "";
  if (!/^\d{4}-\d{2}$/.test(mes)) return new Response("informe ?mes=AAAA-MM", { status: 400 });

  const pedidos = await pedidosDoMes(id, mes);
  const linhas = [
    "plataforma;pedido;dia;status;conta_como_venda;modalidade;total",
    ...pedidos.map((p) =>
      [
        p.canal === "MELI" ? "Mercado Livre" : "Shopee",
        p.orderId,
        p.dia,
        p.status,
        STATUS_NAO_PAGO.has(p.status) ? "nao" : "sim",
        p.logistica ?? "",
        (p.totalCentavos / 100).toFixed(2).replace(".", ","),
      ].join(";"),
    ),
  ];
  return new Response(`﻿${linhas.join("\n")}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="pedidos-${mes}.csv"`,
    },
  });
}
