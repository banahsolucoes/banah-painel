import { Logo } from "@/app/logo";

/** Abas de um cliente: Vendas · Estoque · Ajustar estoque · Preços · Promoções · Custos. */
export function Navegacao({
  clienteId,
  nome,
  atual,
  admin = true,
}: {
  clienteId: string;
  nome: string;
  atual: "vendas" | "estoque" | "estoque-proprio" | "precos" | "promocoes" | "custos";
  /** Dono do cliente vê só a aba Vendas (as demais são da equipe BANAH). */
  admin?: boolean;
}) {
  const abas = [
    { id: "vendas", rotulo: "Vendas", href: `/clientes/${clienteId}/vendas` },
    { id: "estoque", rotulo: "Estoque e previsão", href: `/clientes/${clienteId}/estoque` },
    {
      id: "estoque-proprio",
      rotulo: "Ajustar estoque",
      href: `/clientes/${clienteId}/estoque-proprio`,
    },
    { id: "precos", rotulo: "Preços", href: `/clientes/${clienteId}/precos` },
    { id: "promocoes", rotulo: "Promoções", href: `/clientes/${clienteId}/promocoes` },
    { id: "custos", rotulo: "Custos", href: `/clientes/${clienteId}/custos` },
  ].filter((a) => admin || a.id === "vendas");
  return (
    <nav className="navegacao">
      <Logo />
      {admin && <a href="/">← Clientes</a>}
      <strong>{nome}</strong>
      <div className="abas">
        {abas.map((a) => (
          <a key={a.id} href={a.href} className={a.id === atual ? "aba ativa" : "aba"}>
            {a.rotulo}
          </a>
        ))}
      </div>
    </nav>
  );
}
