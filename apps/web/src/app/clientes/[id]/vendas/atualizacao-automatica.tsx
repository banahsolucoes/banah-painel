"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

/** De quanto em quanto tempo a tela busca os números de novo. */
const INTERVALO_MS = 30_000;
const CHAVE_PAUSA = "banah:vendas:ao-vivo-pausado";

function lerPausa() {
  try {
    return window.localStorage.getItem(CHAVE_PAUSA) === "1";
  } catch {
    return false;
  }
}

function gravarPausa(pausado: boolean) {
  try {
    if (pausado) window.localStorage.setItem(CHAVE_PAUSA, "1");
    else window.localStorage.removeItem(CHAVE_PAUSA);
  } catch {
    // Sem armazenamento (aba anônima etc.): a escolha vale só nesta tela.
  }
}

function haQuanto(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 5) return "agora";
  if (s < 60) return `há ${s} s`;
  return `há ${Math.floor(s / 60)} min`;
}

/**
 * Selo "Ao vivo": recarrega os dados da página a cada 30 s sem piscar
 * (router.refresh mantém o estado dos componentes, como a mensagem do dia aberta).
 * Pausa sozinho com a aba em segundo plano e atualiza na hora ao voltar.
 * Clicar no selo pausa ou retoma; a escolha fica guardada neste navegador.
 */
export function AtualizacaoAutomatica() {
  const router = useRouter();
  const [atualizando, iniciar] = useTransition();
  const [pausado, setPausado] = useState(false);
  const [ultima, setUltima] = useState(() => Date.now());
  const [agora, setAgora] = useState(() => Date.now());
  const ocupado = useRef(false);

  useEffect(() => setPausado(lerPausa()), []);

  // Marca a hora quando a busca termina.
  useEffect(() => {
    ocupado.current = atualizando;
    if (!atualizando) setUltima(Date.now());
  }, [atualizando]);

  useEffect(() => {
    if (pausado) return;
    const atualizar = () => {
      if (ocupado.current || document.visibilityState !== "visible") return;
      iniciar(() => router.refresh());
    };
    const timer = window.setInterval(atualizar, INTERVALO_MS);
    const aoVoltar = () => {
      if (document.visibilityState === "visible") atualizar();
    };
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [pausado, router]);

  // Relógio do "atualizado há X s".
  useEffect(() => {
    const t = window.setInterval(() => setAgora(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  function alternar() {
    const novo = !pausado;
    setPausado(novo);
    gravarPausa(novo);
    if (!novo) iniciar(() => router.refresh());
  }

  return (
    <button
      type="button"
      className={pausado ? "status-ao-vivo pausado" : "status-ao-vivo"}
      onClick={alternar}
      title={
        pausado
          ? "Atualização automática pausada. Clique para voltar a atualizar a cada 30 s."
          : "A tela busca os números de novo a cada 30 s. Clique para pausar."
      }
    >
      <span className="ponto" aria-hidden="true" />
      <strong className="estado">{pausado ? "Pausado" : "Ao vivo"}</strong>
      <span className="quando">
        {atualizando ? "atualizando…" : `atualizado ${haQuanto(agora - ultima)}`}
      </span>
    </button>
  );
}
