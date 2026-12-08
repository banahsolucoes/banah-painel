"use client";

import { useState, useTransition } from "react";
import { gerarMensagemDoDia } from "./actions";

/** Botão "MSG de vendas do dia": gera a mensagem na hora e deixa pronta para copiar. */
export function MensagemDoDia({ clienteId }: { clienteId: string }) {
  const [aberto, setAberto] = useState(false);
  const [msg, setMsg] = useState<{ mensagem: string; erros: string[]; geradaEm: string } | null>(
    null,
  );
  const [copiado, setCopiado] = useState(false);
  const [gerando, iniciar] = useTransition();

  function gerar() {
    setAberto(true);
    setCopiado(false);
    iniciar(async () => setMsg(await gerarMensagemDoDia(clienteId)));
  }

  async function copiar() {
    if (!msg?.mensagem) return;
    try {
      await navigator.clipboard.writeText(msg.mensagem);
      setCopiado(true);
    } catch {
      setCopiado(false);
      window.prompt("Copie a mensagem:", msg.mensagem);
    }
  }

  return (
    <>
      <button type="button" onClick={gerar} disabled={gerando}>
        {gerando ? "Contando envios…" : "📦 MSG de vendas do dia"}
      </button>

      {aberto && (
        <div className="cartao" style={{ marginTop: 12 }}>
          {gerando && <p className="suave">Consultando Mercado Livre e Shopee…</p>}
          {!gerando && msg && (
            <>
              {msg.erros.map((e) => (
                <div key={e} className="aviso" style={{ borderLeftColor: "var(--alerta)" }}>
                  {e}
                </div>
              ))}
              {msg.mensagem && (
                <>
                  <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: 0 }}>
                    {msg.mensagem}
                  </pre>
                  <div className="linha" style={{ marginTop: 12, justifyContent: "flex-start" }}>
                    <button type="button" onClick={copiar}>
                      {copiado ? "✓ Copiada" : "Copiar"}
                    </button>
                    <button type="button" className="botao secundario" onClick={gerar}>
                      Atualizar
                    </button>
                    <button
                      type="button"
                      className="botao secundario"
                      onClick={() => setAberto(false)}
                    >
                      Fechar
                    </button>
                    <span className="suave pequeno">Contagem das {msg.geradaEm}</span>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
