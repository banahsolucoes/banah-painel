"use client";

import {
  type BaseDesconto,
  calcularDesconto,
  checarNovoPreco,
  checarPeriodo,
  checarPrecoPromocional,
  lerPorcentagem,
  lerValorReais,
} from "@banah/core";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EstadoItem, PedidoMassa } from "@/lib/promocoes-massa";
import { enviarPromocoes, lerPromocoes, type Simulacao, simular } from "./actions";

export type Linha = {
  itemId: string;
  sku: string | null;
  titulo: string;
  permalink: string | null;
  tipo: string;
  cheioCentavos: number;
  precoCentavos: number;
  recebeCentavos: number | null;
  margemCentavos: number | null;
  margemPct: number | null;
};

type Edicao = {
  /** Texto do preço cheio; null = não mexeu. */
  cheio: string | null;
  base: BaseDesconto;
  texto: string;
  inicio: string;
  fim: string;
  destino: string;
};
type Envio = { fase: "enviando" | "ok" | "erro"; mensagem: string };

const PROPRIO = "PROPRIO";
const LOTE_LEITURA = 10;
const LOTE_ENVIO = 3;

const reais = (c: number | null | undefined) =>
  c === null || c === undefined
    ? "—"
    : (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const texto = (c: number) => (c / 100).toFixed(2).replace(".", ",");
const diaMes = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "—");

/** Tudo que a linha mostra e envia, calculado a partir do que foi digitado. */
function analisar(l: Linha, e: Edicao, estado: EstadoItem | undefined, hoje: string) {
  const cheioVisto = estado?.cheioCentavos ?? l.cheioCentavos;
  const cheioLido = e.cheio === null ? cheioVisto : lerValorReais(e.cheio);
  const cheio = cheioLido ?? 0;
  const mudaCheio = cheioLido !== cheioVisto;
  const destino = estado?.destinos.find((d) => d.chave === e.destino);
  const temDesconto = e.texto.trim() !== "";
  const desconto = temDesconto
    ? calcularDesconto(
        cheio,
        e.base,
        e.base === "pct" ? lerPorcentagem(e.texto) : lerValorReais(e.texto),
      )
    : null;
  const editada = temDesconto || mudaCheio;
  const proprio = e.destino === PROPRIO;

  let erro: string | null = null;
  if (editada) {
    if (cheioLido === null || cheioLido <= 0) erro = "Preço cheio inválido.";
    else if (temDesconto)
      erro =
        checarPrecoPromocional({
          cheioCentavos: cheio,
          finalCentavos: desconto?.finalCentavos ?? null,
          limites: mudaCheio || !destino ? { minCentavos: null, maxCentavos: null } : destino,
          descontoProprio: proprio,
        }) ?? (proprio ? checarPeriodo(e.inicio, e.fim, hoje) : null);
  }

  const alertas: string[] = [];
  if (editada && !erro) {
    const preco = mudaCheio ? checarNovoPreco(cheioVisto, cheio, false) : null;
    if (preco && !preco.ok)
      alertas.push(`preço cheio vai de ${reais(cheioVisto)} para ${reais(cheio)}`);
    const ativas = [
      ...(estado?.destinos.filter((d) => d.participando) ?? []),
      ...(estado?.outras ?? []),
    ];
    if (mudaCheio && cheio > cheioVisto && ativas.length > 0)
      alertas.push("subir o preço cheio tira o anúncio das promoções atuais");
    if (temDesconto && proprio && destino?.participando)
      alertas.push(`substitui o desconto próprio de ${reais(destino.precoCentavos)}`);
    if (temDesconto && proprio && estado?.destinos.some((d) => d.tipo === "DEAL" && d.participando))
      alertas.push("está numa campanha tradicional: o desconto só começa quando ela acabar");
  }

  // Preço usado em "você recebe": o que está sendo digitado ou, sem edição, o que vale hoje no
  // ML quando ele já não é o da última coleta (por exemplo, logo depois de enviar).
  let precoSimulado = temDesconto ? (desconto?.finalCentavos ?? null) : mudaCheio ? cheio : null;
  if (!editada && estado) {
    const valendo = [
      ...estado.destinos.filter(
        (d) => d.participando && (!d.inicio || d.inicio.slice(0, 10) <= hoje),
      ),
      ...estado.outras,
    ].flatMap((d) => (d.precoCentavos === null ? [] : [d.precoCentavos]));
    const agora = Math.min(cheioVisto, ...valendo);
    if (agora !== l.precoCentavos) precoSimulado = agora;
  }
  return {
    cheioVisto,
    cheio,
    mudaCheio,
    destino,
    desconto,
    editada,
    erro,
    alertas,
    proprio,
    precoSimulado,
  };
}

export function TabelaMassa({
  clienteId,
  linhas,
  hoje,
  fimPadrao,
}: {
  clienteId: string;
  linhas: Linha[];
  hoje: string;
  fimPadrao: string;
}) {
  const [estados, setEstados] = useState<Record<string, EstadoItem>>({});
  const [errosLeitura, setErrosLeitura] = useState<Record<string, string>>({});
  const [edicoes, setEdicoes] = useState<Record<string, Edicao>>({});
  const [envios, setEnvios] = useState<Record<string, Envio>>({});
  const [simulacoes, setSimulacoes] = useState<Record<string, Simulacao>>({});
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(new Set());
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"todos" | "sem" | "com" | "editados" | "erro">("todos");
  const [lote, setLote] = useState({
    base: "pct" as BaseDesconto,
    texto: "",
    inicio: hoje,
    fim: fimPadrao,
  });
  const [lidos, setLidos] = useState(0);
  const [confirmando, setConfirmando] = useState<string[] | null>(null);
  const [enviando, setEnviando] = useState(false);

  const vazia = useMemo<Edicao>(
    () => ({ cheio: null, base: "pct", texto: "", inicio: hoje, fim: fimPadrao, destino: PROPRIO }),
    [hoje, fimPadrao],
  );

  // Lê no ML, aos poucos, as promoções e a faixa de preço de cada anúncio.
  const leitura = useRef(false);
  useEffect(() => {
    if (leitura.current) return;
    leitura.current = true;
    void (async () => {
      const ids = linhas.map((l) => l.itemId);
      for (let i = 0; i < ids.length; i += LOTE_LEITURA) {
        const parte = ids.slice(i, i + LOTE_LEITURA);
        try {
          const r = await lerPromocoes(clienteId, parte);
          setEstados((s) => ({
            ...s,
            ...Object.fromEntries(r.flatMap((x) => (x.estado ? [[x.itemId, x.estado]] : []))),
          }));
          const falhas = r.flatMap((x) => (x.erro ? [[x.itemId, x.erro]] : []));
          if (falhas.length) setErrosLeitura((s) => ({ ...s, ...Object.fromEntries(falhas) }));
        } catch {
          setErrosLeitura((s) => ({
            ...s,
            ...Object.fromEntries(parte.map((x) => [x, "Não consegui ler no ML."])),
          }));
        }
        setLidos(Math.min(i + LOTE_LEITURA, ids.length));
      }
    })();
  }, [clienteId, linhas]);

  const analises = useMemo(
    () =>
      new Map(
        linhas.map((l) => [
          l.itemId,
          analisar(l, edicoes[l.itemId] ?? vazia, estados[l.itemId], hoje),
        ]),
      ),
    [linhas, edicoes, estados, vazia, hoje],
  );

  // Recalcula "você recebe" quando a pessoa para de digitar.
  const pedidas = useRef(new Set<string>());
  useEffect(() => {
    const faltam: { itemId: string; finalCentavos: number }[] = [];
    for (const [itemId, a] of analises) {
      const final = a.precoSimulado;
      if (final && final > 0 && !a.erro && !pedidas.current.has(`${itemId}|${final}`))
        faltam.push({ itemId, finalCentavos: final });
    }
    if (faltam.length === 0) return;
    const t = setTimeout(async () => {
      for (const f of faltam) pedidas.current.add(`${f.itemId}|${f.finalCentavos}`);
      for (let i = 0; i < faltam.length; i += 25) {
        const parte = faltam.slice(i, i + 25);
        try {
          const r = await simular(clienteId, parte);
          setSimulacoes((s) => ({
            ...s,
            ...Object.fromEntries(r.map((x) => [`${x.itemId}|${x.finalCentavos}`, x])),
          }));
        } catch {
          // Deixa pedir de novo na próxima edição; a linha mostra "—" enquanto isso.
          for (const f of parte) pedidas.current.delete(`${f.itemId}|${f.finalCentavos}`);
        }
      }
    }, 600);
    return () => clearTimeout(t);
  }, [analises, clienteId]);

  const temEdicao = [...analises.values()].some((a) => a.editada);
  useEffect(() => {
    if (!temEdicao) return;
    const avisar = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [temEdicao]);

  const editar = useCallback(
    (itemId: string, mudanca: Partial<Edicao>) => {
      setEdicoes((s) => ({ ...s, [itemId]: { ...(s[itemId] ?? vazia), ...mudanca } }));
      setEnvios((s) => {
        if (!s[itemId]) return s;
        const { [itemId]: _, ...resto } = s;
        return resto;
      });
    },
    [vazia],
  );
  const marcar = useCallback((itemId: string) => {
    setMarcados((s) => {
      const n = new Set(s);
      if (!n.delete(itemId)) n.add(itemId);
      return n;
    });
  }, []);

  const termo = busca.trim().toLowerCase();
  const passa = (l: Linha, f: typeof filtro) => {
    const est = estados[l.itemId];
    const comPromo = est
      ? est.destinos.some((d) => d.participando) || est.outras.length > 0
      : l.precoCentavos < l.cheioCentavos;
    const a = analises.get(l.itemId);
    if (f === "sem") return !comPromo;
    if (f === "com") return comPromo;
    if (f === "editados") return Boolean(a?.editada);
    if (f === "erro") return Boolean(a?.erro) || envios[l.itemId]?.fase === "erro";
    return true;
  };
  const visiveis = linhas.filter(
    (l) =>
      passa(l, filtro) &&
      (!termo ||
        l.titulo.toLowerCase().includes(termo) ||
        l.itemId.toLowerCase().includes(termo) ||
        (l.sku ?? "").toLowerCase().includes(termo)),
  );
  const marcadosVisiveis = visiveis.filter((l) => marcados.has(l.itemId));
  const prontos = linhas.filter((l) => {
    const a = analises.get(l.itemId);
    return a?.editada && !a.erro && estados[l.itemId];
  });
  const comErro = linhas.filter((l) => analises.get(l.itemId)?.erro).length;

  const aplicarLote = () => {
    for (const l of marcadosVisiveis)
      editar(l.itemId, {
        ...(lote.texto.trim() ? { base: lote.base, texto: lote.texto } : {}),
        inicio: lote.inicio,
        fim: lote.fim,
      });
  };

  const alertasDe = (itemId: string) => {
    const a = analises.get(itemId);
    if (!a) return [];
    const margem = simulacoes[`${itemId}|${a.precoSimulado}`]?.margemCentavos;
    return [
      ...a.alertas,
      ...(margem !== null && margem !== undefined && margem < 0
        ? [`margem negativa de ${reais(margem)} por venda`]
        : []),
    ];
  };

  const enviar = async (ids: string[]) => {
    setConfirmando(null);
    setEnviando(true);
    const pedidos = ids.flatMap((itemId): PedidoMassa[] => {
      const a = analises.get(itemId);
      const e = edicoes[itemId];
      if (!a || !e || a.erro) return [];
      return [
        {
          itemId,
          destino: e.destino,
          cheioVistoCentavos: a.cheioVisto,
          cheioNovoCentavos: a.mudaCheio ? a.cheio : null,
          finalCentavos: a.desconto?.finalCentavos ?? null,
          inicio: e.inicio,
          fim: e.fim,
          confirmado: true,
        },
      ];
    });
    for (let i = 0; i < pedidos.length; i += LOTE_ENVIO) {
      const parte = pedidos.slice(i, i + LOTE_ENVIO);
      const marcarFase = (envio: Envio) =>
        setEnvios((s) => ({ ...s, ...Object.fromEntries(parte.map((p) => [p.itemId, envio])) }));
      marcarFase({ fase: "enviando", mensagem: "Enviando…" });
      try {
        const r = await enviarPromocoes(clienteId, parte);
        setEstados((s) => ({
          ...s,
          ...Object.fromEntries(r.flatMap((x) => (x.estado ? [[x.itemId, x.estado]] : []))),
        }));
        setEnvios((s) => ({
          ...s,
          ...Object.fromEntries(
            r.map((x) => [x.itemId, { fase: x.ok ? "ok" : "erro", mensagem: x.mensagem } as Envio]),
          ),
        }));
        // O que deu certo sai da fila; o que falhou fica preenchido para corrigir.
        setEdicoes((s) => {
          const n = { ...s };
          for (const x of r) if (x.ok) delete n[x.itemId];
          return n;
        });
      } catch {
        marcarFase({
          fase: "erro",
          mensagem:
            "Sem resposta do painel. Atualize a página e confira a promoção antes de enviar de novo.",
        });
      }
    }
    setEnviando(false);
  };
  const enviarLinha = useCallback((itemId: string) => setConfirmando([itemId]), []);

  const FILTROS = [
    ["todos", "Todos"],
    ["sem", "Sem promoção"],
    ["com", "Em promoção"],
    ["editados", "Preenchidos"],
    ["erro", "Com erro"],
  ] as const;
  const comAlerta = (confirmando ?? []).filter((id) => alertasDe(id).length > 0);

  return (
    <>
      <div className="linha massa-filtros">
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por SKU, título ou MLB"
          aria-label="Buscar"
        />
        <div className="abas">
          {FILTROS.map(([k, r]) => (
            <button
              key={k}
              type="button"
              className={filtro === k ? "aba ativa" : "aba"}
              aria-pressed={filtro === k}
              onClick={() => setFiltro(k)}
            >
              {r} ({linhas.filter((l) => passa(l, k)).length})
            </button>
          ))}
        </div>
        <span className="suave pequeno" aria-live="polite">
          {lidos < linhas.length
            ? `Lendo as regras no Mercado Livre: ${lidos} de ${linhas.length}`
            : `${linhas.length} anúncios lidos no Mercado Livre`}
        </span>
      </div>

      <fieldset className="cartao massa-lote" disabled={enviando}>
        <legend>Preencher os marcados de uma vez ({marcadosVisiveis.length})</legend>
        <label>
          Desconto
          <span className="massa-par">
            <input
              value={lote.texto}
              inputMode="decimal"
              onChange={(e) => setLote({ ...lote, texto: e.target.value })}
            />
            <select
              aria-label="Tipo de desconto"
              value={lote.base}
              onChange={(e) => setLote({ ...lote, base: e.target.value as BaseDesconto })}
            >
              <option value="pct">%</option>
              <option value="valor">R$ de desconto</option>
              <option value="final">R$ valor final</option>
            </select>
          </span>
        </label>
        <label>
          Início
          <input
            type="date"
            min={hoje}
            value={lote.inicio}
            onChange={(e) => setLote({ ...lote, inicio: e.target.value })}
          />
        </label>
        <label>
          Fim (até 14 dias)
          <input
            type="date"
            min={lote.inicio}
            value={lote.fim}
            onChange={(e) => setLote({ ...lote, fim: e.target.value })}
          />
        </label>
        <button
          type="button"
          className="botao secundario"
          disabled={marcadosVisiveis.length === 0}
          onClick={aplicarLote}
        >
          Preencher
        </button>
      </fieldset>

      <div className="massa-rolagem">
        <table className="tabela massa">
          <thead>
            <tr>
              <th>
                <span className="massa-produto">
                  <input
                    type="checkbox"
                    aria-label="Marcar todos os visíveis"
                    checked={visiveis.length > 0 && marcadosVisiveis.length === visiveis.length}
                    onChange={(e) => {
                      const n = new Set(marcados);
                      for (const l of visiveis)
                        if (e.target.checked) n.add(l.itemId);
                        else n.delete(l.itemId);
                      setMarcados(n);
                    }}
                  />
                  SKU e produto
                </span>
              </th>
              <th>Hoje</th>
              <th>Preço cheio</th>
              <th>Promoção</th>
              <th>Desconto %</th>
              <th>Desconto R$</th>
              <th>Valor final</th>
              <th>Você recebe</th>
              <th>Margem</th>
              <th>Início e fim</th>
              <th>Resultado</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={11} className="suave">
                  Nenhum anúncio nesta visão.
                </td>
              </tr>
            )}
            {visiveis.map((l) => {
              const e = edicoes[l.itemId] ?? vazia;
              const final = analises.get(l.itemId)?.precoSimulado;
              return (
                <LinhaMassa
                  key={l.itemId}
                  linha={l}
                  edicao={e}
                  estado={estados[l.itemId]}
                  erroLeitura={errosLeitura[l.itemId]}
                  envio={envios[l.itemId]}
                  simulacao={final ? simulacoes[`${l.itemId}|${final}`] : undefined}
                  marcado={marcados.has(l.itemId)}
                  bloqueado={enviando}
                  hoje={hoje}
                  editar={editar}
                  marcar={marcar}
                  enviar={enviarLinha}
                />
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="massa-rodape">
        {confirmando ? (
          <div className="massa-confirmar" role="alertdialog" aria-label="Confirmar envio">
            <strong>
              Enviar {confirmando.length} {confirmando.length === 1 ? "anúncio" : "anúncios"} ao
              Mercado Livre?
            </strong>
            {comAlerta.length > 0 && (
              <ul>
                {comAlerta.map((id) => (
                  <li key={id}>
                    <strong>{linhas.find((l) => l.itemId === id)?.sku ?? id}</strong>:{" "}
                    {alertasDe(id).join("; ")}
                  </li>
                ))}
              </ul>
            )}
            <div className="massa-par">
              <button type="button" onClick={() => enviar(confirmando)}>
                Confirmar e enviar
              </button>
              <button
                type="button"
                className="botao secundario"
                onClick={() => setConfirmando(null)}
              >
                Voltar
              </button>
            </div>
          </div>
        ) : (
          <>
            <span>
              {prontos.length} {prontos.length === 1 ? "pronto" : "prontos"} para enviar
              {comErro > 0 && <span className="negativo"> · {comErro} para corrigir</span>}
            </span>
            <button
              type="button"
              disabled={enviando || prontos.length === 0}
              onClick={() => setConfirmando(prontos.map((l) => l.itemId))}
            >
              {enviando ? "Enviando…" : "Enviar ao Mercado Livre"}
            </button>
          </>
        )}
      </div>
    </>
  );
}

const LinhaMassa = memo(function LinhaMassa({
  linha: l,
  edicao: e,
  estado,
  erroLeitura,
  envio,
  simulacao,
  marcado,
  bloqueado,
  hoje,
  editar,
  marcar,
  enviar,
}: {
  linha: Linha;
  edicao: Edicao;
  estado: EstadoItem | undefined;
  erroLeitura: string | undefined;
  envio: Envio | undefined;
  simulacao: Simulacao | undefined;
  marcado: boolean;
  bloqueado: boolean;
  hoje: string;
  editar: (itemId: string, m: Partial<Edicao>) => void;
  marcar: (itemId: string) => void;
  enviar: (itemId: string) => void;
}) {
  const a = analisar(l, e, estado, hoje);
  const nome = l.sku ?? l.itemId;
  const ativas = [
    ...(estado?.destinos.filter((d) => d.participando) ?? []),
    ...(estado?.outras ?? []),
  ];
  // O campo digitado mostra o texto cru; os outros dois mostram o valor calculado.
  const campo = (base: BaseDesconto) => {
    if (e.base === base) return e.texto;
    if (!a.desconto) return "";
    if (base === "pct") return a.desconto.pct.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
    return texto(base === "valor" ? a.desconto.valorCentavos : a.desconto.finalCentavos);
  };
  const entrada = (base: BaseDesconto, rotulo: string) => (
    <input
      className="massa-campo"
      inputMode="decimal"
      aria-label={`${rotulo} de ${nome}`}
      aria-invalid={Boolean(a.erro)}
      disabled={bloqueado}
      value={campo(base)}
      onChange={(ev) => editar(l.itemId, { base, texto: ev.target.value })}
    />
  );
  const mostra = a.erro ? undefined : a.precoSimulado === null ? l : simulacao;
  const d = a.destino;

  return (
    <tr className={a.erro || envio?.fase === "erro" ? "com-erro" : a.editada ? "editada" : ""}>
      <td>
        <div className="massa-produto">
          <input
            type="checkbox"
            aria-label={`Marcar ${nome}`}
            checked={marcado}
            onChange={() => marcar(l.itemId)}
          />
          <div>
            <div className="forte">
              <a
                href={`https://www.mercadolivre.com.br/anuncios/${l.itemId}/modificar`}
                target="_blank"
                rel="noreferrer"
                title="Editar o anúncio no Mercado Livre"
              >
                {l.sku ?? "sem SKU"}
              </a>
            </div>
            <div className="massa-titulo" title={l.titulo}>
              {l.permalink ? (
                <a href={l.permalink} target="_blank" rel="noreferrer">
                  {l.titulo}
                </a>
              ) : (
                l.titulo
              )}
            </div>
            <div className="suave pequeno">
              {l.itemId} · {l.tipo}
            </div>
          </div>
        </div>
      </td>
      <td>
        {!estado ? (
          <span className={erroLeitura ? "negativo pequeno" : "suave pequeno"}>
            {erroLeitura ?? "lendo…"}
          </span>
        ) : ativas.length === 0 ? (
          <span className="suave pequeno">sem promoção</span>
        ) : (
          ativas.map((p) => (
            <div key={`${p.nome}-${p.fim}`} className="pequeno">
              <span className="forte">{reais(p.precoCentavos)}</span> {p.nome}
              {p.fim && ` até ${diaMes(p.fim)}`}
            </div>
          ))
        )}
      </td>
      <td>
        <input
          className="massa-campo"
          inputMode="decimal"
          aria-label={`Preço cheio de ${nome}`}
          disabled={bloqueado}
          value={e.cheio ?? texto(a.cheioVisto)}
          onChange={(ev) => editar(l.itemId, { cheio: ev.target.value })}
        />
        {a.mudaCheio && <div className="suave pequeno">era {reais(a.cheioVisto)}</div>}
      </td>
      <td>
        <select
          className="massa-destino"
          aria-label={`Promoção de ${nome}`}
          disabled={bloqueado || !estado}
          value={e.destino}
          onChange={(ev) => editar(l.itemId, { destino: ev.target.value })}
        >
          {(estado?.destinos ?? [{ chave: PROPRIO, nome: "Desconto próprio" }]).map((x) => (
            <option key={x.chave} value={x.chave}>
              {x.nome}
            </option>
          ))}
        </select>
        {a.mudaCheio ? (
          <div className="suave pequeno">a faixa muda com o preço novo</div>
        ) : (
          d &&
          (d.minCentavos !== null || d.maxCentavos !== null) && (
            <div className="suave pequeno">
              ML aceita {reais(d.minCentavos)} a {reais(d.maxCentavos)}
            </div>
          )
        )}
        {!a.mudaCheio && d?.sugeridoCentavos && (
          <button
            type="button"
            className="massa-sugestao"
            disabled={bloqueado}
            onClick={() =>
              editar(l.itemId, { base: "final", texto: texto(d.sugeridoCentavos as number) })
            }
          >
            usar sugerido {reais(d.sugeridoCentavos)}
          </button>
        )}
      </td>
      <td>{entrada("pct", "Desconto em %")}</td>
      <td>{entrada("valor", "Desconto em R$")}</td>
      <td>{entrada("final", "Valor final")}</td>
      <td className="num forte destaque-recebe">{reais(mostra?.recebeCentavos)}</td>
      <td className="num">
        {mostra?.margemCentavos == null ? (
          "—"
        ) : (
          <span className={mostra.margemCentavos < 0 ? "negativo" : "positivo"}>
            {reais(mostra.margemCentavos)}
            <div className="pequeno">
              {mostra.margemPct?.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%
            </div>
          </span>
        )}
      </td>
      <td>
        {a.proprio ? (
          <div className="massa-datas">
            <input
              type="date"
              className="massa-data"
              aria-label={`Início de ${nome}`}
              min={hoje}
              disabled={bloqueado}
              value={e.inicio}
              onChange={(ev) => editar(l.itemId, { inicio: ev.target.value })}
            />
            <input
              type="date"
              className="massa-data"
              aria-label={`Fim de ${nome}`}
              min={e.inicio}
              disabled={bloqueado}
              value={e.fim}
              onChange={(ev) => editar(l.itemId, { fim: ev.target.value })}
            />
          </div>
        ) : (
          <span className="suave pequeno">
            datas da campanha: {diaMes(d?.inicio ?? null)} a {diaMes(d?.fim ?? null)}
          </span>
        )}
      </td>
      <td className="massa-resultado">
        {a.erro ? (
          <span className="negativo pequeno">{a.erro}</span>
        ) : envio ? (
          <span
            className={`pequeno ${envio.fase === "ok" ? "positivo" : envio.fase === "erro" ? "negativo" : "suave"}`}
          >
            {envio.mensagem}
          </span>
        ) : (
          a.alertas.map((t) => (
            <div key={t} className="pequeno massa-alerta">
              {t}
            </div>
          ))
        )}
        {a.editada && !a.erro && envio?.fase !== "enviando" && (
          <button
            type="button"
            className="botao secundario massa-enviar"
            disabled={bloqueado || !estado}
            onClick={() => enviar(l.itemId)}
          >
            Enviar só este
          </button>
        )}
      </td>
    </tr>
  );
});
