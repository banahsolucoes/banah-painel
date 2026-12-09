import { type Db, jobs } from "@banah/db";
import { log } from "@banah/shared";
import { type SQL, sql } from "drizzle-orm";
import { proximaEspera, RESERVA_EXPIRA_MIN } from "./backoff";

export * from "./backoff";

export type Job = typeof jobs.$inferSelect;
export type Handler = (job: Job) => Promise<void>;

/**
 * Enfileira uma tarefa. Mesma chave nunca gera tarefa duplicada: se já existe,
 * não faz nada. Com `reabrir: true`, uma tarefa já concluída ou que falhou
 * volta para a fila (usado para reprocessar de propósito).
 */
export async function enfileirar(
  db: Db,
  t: {
    clienteId: string;
    tipo: string;
    chaveUnica: string;
    payload?: unknown;
    executarEm?: Date;
    reabrir?: boolean;
  },
) {
  const insercao = db.insert(jobs).values({
    clienteId: t.clienteId,
    tipo: t.tipo,
    chaveUnica: t.chaveUnica,
    payload: t.payload ?? {},
    executarEm: t.executarEm ?? new Date(),
  });
  if (!t.reabrir) {
    await insercao.onConflictDoNothing({ target: jobs.chaveUnica });
    return;
  }
  await insercao.onConflictDoUpdate({
    target: jobs.chaveUnica,
    set: {
      status: "pendente",
      tentativas: 0,
      payload: sql`excluded.payload`,
      executarEm: sql`excluded.executar_em`,
      ultimoErro: null,
      atualizadoEm: sql`now()`,
    },
    setWhere: sql`${jobs.status} in ('concluido', 'falhou')`,
  });
}

/**
 * Reserva até `limite` tarefas prontas. FOR UPDATE SKIP LOCKED garante que duas
 * execuções simultâneas nunca peguem a mesma tarefa. Também recupera tarefas
 * presas em "executando" por uma execução que morreu.
 */
export async function reservar(
  db: Db,
  limite: number,
  /** Padrões (LIKE) de chave_unica que passam na frente da fila, em ordem. */
  prioridade: string[] = [],
): Promise<Job[]> {
  const ordem: SQL =
    prioridade.length > 0
      ? sql`case ${sql.join(
          prioridade.map((p, i) => sql`when chave_unica like ${p} then ${i}`),
          sql` `,
        )} else ${prioridade.length} end, executar_em`
      : sql`executar_em`;
  const linhas = await db.execute(sql`
    update jobs set status = 'executando', reservado_em = now(),
      tentativas = tentativas + 1, atualizado_em = now()
    where id in (
      select id from jobs
      where (status = 'pendente' and executar_em <= now())
         or (status = 'executando' and reservado_em < now() - make_interval(mins => ${RESERVA_EXPIRA_MIN}))
      order by ${ordem}
      limit ${limite}
      for update skip locked
    )
    returning id, cliente_id as "clienteId", tipo, chave_unica as "chaveUnica", payload, status,
      tentativas, executar_em as "executarEm", reservado_em as "reservadoEm",
      ultimo_erro as "ultimoErro", criado_em as "criadoEm", atualizado_em as "atualizadoEm"
  `);
  return linhas as unknown as Job[];
}

async function concluir(db: Db, id: number) {
  await db.execute(
    sql`update jobs set status = 'concluido', ultimo_erro = null, atualizado_em = now() where id = ${id}`,
  );
}

async function registrarFalha(db: Db, job: Job, erro: unknown) {
  const msg = erro instanceof Error ? erro.message : String(erro);
  const espera = proximaEspera(job.tentativas);
  if (espera === null) {
    await db.execute(sql`update jobs set status = 'falhou', ultimo_erro = ${msg},
      atualizado_em = now() where id = ${job.id}`);
    log.error("tarefa falhou de vez", { jobId: job.id, tipo: job.tipo, erro: msg });
    return;
  }
  await db.execute(sql`update jobs set status = 'pendente', ultimo_erro = ${msg},
    executar_em = now() + make_interval(mins => ${espera}), atualizado_em = now() where id = ${job.id}`);
  log.warn("tarefa vai tentar de novo", { jobId: job.id, tipo: job.tipo, esperaMin: espera });
}

/**
 * Executa um lote de tarefas. Chamado pelo cron a cada 5 minutos.
 * Para sozinho quando o tempo acaba, deixando o resto para a próxima chamada.
 */
export async function executarLote(
  db: Db,
  handlers: Record<string, Handler>,
  opcoes: {
    limite?: number;
    tempoMaxMs?: number;
    /** Tempo máximo de uma tarefa; passou disso, vai para nova tentativa e a rodada segue. */
    tempoTarefaMs?: number;
    prioridade?: string[];
  } = {},
) {
  const inicio = Date.now();
  const tempoMax = opcoes.tempoMaxMs ?? 240_000;
  const tempoTarefa = opcoes.tempoTarefaMs ?? 90_000;
  const reservadas = await reservar(db, opcoes.limite ?? 10, opcoes.prioridade);
  const resultado = { reservadas: reservadas.length, ok: 0, erro: 0, adiadas: 0 };

  for (const job of reservadas) {
    if (Date.now() - inicio > tempoMax) {
      // Devolve para a fila sem contar como tentativa.
      await db.execute(sql`update jobs set status = 'pendente', tentativas = tentativas - 1,
        reservado_em = null where id = ${job.id}`);
      resultado.adiadas++;
      continue;
    }
    const handler = handlers[job.tipo];
    try {
      if (!handler) throw new Error(`Nenhum handler para o tipo de tarefa "${job.tipo}"`);
      let relogio: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        handler(job),
        new Promise<never>((_, rejeitar) => {
          relogio = setTimeout(
            () => rejeitar(new Error(`tarefa passou de ${tempoTarefa / 1000}s`)),
            tempoTarefa,
          );
        }),
      ]).finally(() => clearTimeout(relogio));
      await concluir(db, job.id);
      resultado.ok++;
    } catch (erro) {
      await registrarFalha(db, job, erro);
      resultado.erro++;
    }
  }
  return resultado;
}

/**
 * Pega uma trava com prazo. Devolve true se conseguiu. Trava vencida (processo que morreu)
 * é tomada na hora; trava válida de outro dono, não.
 */
export async function pegarTrava(db: Db, nome: string, dono: string, validadeMs: number) {
  const linhas = (await db.execute(sql`
    insert into travas (nome, dono, ate)
    values (${nome}, ${dono}, now() + make_interval(secs => ${validadeMs / 1000}))
    on conflict (nome) do update set dono = excluded.dono, ate = excluded.ate
      where travas.ate < now()
    returning dono
  `)) as unknown as { dono: string }[];
  return linhas[0]?.dono === dono;
}

export async function soltarTrava(db: Db, nome: string, dono: string) {
  await db.execute(sql`delete from travas where nome = ${nome} and dono = ${dono}`);
}
