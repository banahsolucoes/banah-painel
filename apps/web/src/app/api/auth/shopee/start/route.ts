import { urlDeAutorizacao } from "@banah/connector-shopee";
import { clientes, db } from "@banah/db";
import { appEnv } from "@banah/shared";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { shopeeApp } from "@/lib/config";
import { exigirAdmin } from "@/lib/sessao";

export const dynamic = "force-dynamic";

/** Início da conexão: /api/auth/shopee/start?cliente=<id>. Só admin. */
export async function GET(request: Request) {
  await exigirAdmin();
  const clienteId = new URL(request.url).searchParams.get("cliente");
  if (!clienteId) return new Response("informe ?cliente=<id>", { status: 400 });

  const cliente = await db().query.clientes.findFirst({ where: eq(clientes.id, clienteId) });
  if (!cliente) return new Response("cliente não encontrado", { status: 404 });

  // A Shopee não devolve "state": o cliente da conexão fica num cookie de 10 minutos.
  const loja = await cookies();
  loja.set("sh_cliente", clienteId, {
    httpOnly: true,
    secure: appEnv() !== "local",
    sameSite: "lax",
    path: "/api/auth/shopee",
    maxAge: 600,
  });

  return Response.redirect(urlDeAutorizacao(shopeeApp()), 302);
}
