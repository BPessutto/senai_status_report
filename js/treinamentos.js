// Regras puras do módulo de Treinamentos (sem DOM, sem Supabase) — testáveis em
// Node (tests/treinamentos.test.mjs) e usadas por painel.html e treinamento.html.
//
// DEFINIÇÃO DE CARGA (V1): carga_horaria é CARGA OPERACIONAL DE INSTRUTORES —
// a soma das horas de todos os instrutores em todas as aulas. Dois instrutores
// com 8h na mesma data consomem 16h da carga. NÃO é a carga pedagógica de
// hora-aula do curso (que pode ser outra grandeza). Mesma sistemática por
// profissional das assessorias (horasNoDia = soma de participantes[].horas).
//
// Cada aula é uma linha (treinamento, data, instrutor) de treinamento_aulas:
//   planejada  = realizada false -> conta em PLANEJADO (horas_planejadas)
//   realizada  = realizada true  -> conta em REALIZADO (horas_realizadas) e
//                NUNCA em planejado (sem dupla contagem).

export const STATUS_TREINAMENTO = [
  { id: 'planejado',    label: 'Planejado' },
  { id: 'em_andamento', label: 'Em andamento' },
  { id: 'concluido',    label: 'Concluído' },
  { id: 'cancelado',    label: 'Cancelado' },
];

export const DESLOCAMENTO_MAX = 2; // mesma regra do resto do sistema: opcional, até 2h

export function statusLabel(id) {
  const s = STATUS_TREINAMENTO.find(x => x.id === id);
  return s ? s.label : '—';
}

// Treinamento que ainda "ocupa agenda" (aparece como ativo/planejado no card).
export function statusAtivo(id) { return id === 'planejado' || id === 'em_andamento'; }
export function statusEncerrado(id) { return id === 'concluido' || id === 'cancelado'; }

// Evita lixo de ponto flutuante (0.1 + 0.2) nos totais mostrados.
export function arred(n) { return Math.round((Number(n) || 0) * 100) / 100; }

// Aceita "8", "8,5", 8.5 — devolve número ou NaN.
export function parseHoras(v) {
  if (typeof v === 'number') return v;
  const t = String(v ?? '').trim().replace(',', '.');
  if (t === '') return NaN;
  return Number(t);
}

// Validação do cadastro/edição. Retorna { ok, erros: { campo: mensagem } }.
export function validarTreinamento({ empresa, nome, carga, dataInicio, dataFim }) {
  const erros = {};
  if (!String(empresa ?? '').trim()) erros.empresa = 'Informe a empresa ou cliente.';
  if (!String(nome ?? '').trim()) erros.nome = 'Informe o nome do treinamento.';
  const c = parseHoras(carga);
  if (!Number.isFinite(c) || c <= 0) erros.carga = 'Informe uma carga horária maior que zero.';
  if (dataInicio && dataFim && dataFim < dataInicio) {
    erros.dataFim = 'A data final não pode ser anterior à data inicial.';
  }
  return { ok: Object.keys(erros).length === 0, erros };
}

export function validarDeslocamento(v) {
  if (v === '' || v == null) return { ok: true, valor: 0 };
  const n = parseHoras(v);
  if (!Number.isFinite(n) || n < 0 || n > DESLOCAMENTO_MAX) {
    return { ok: false, valor: NaN, erro: `Deslocamento deve estar entre 0 e ${DESLOCAMENTO_MAX}h.` };
  }
  return { ok: true, valor: n };
}

// Quatro indicadores. A planejar nunca fica negativo (excesso planejado não
// vira "horas negativas": só zera).
export function resumoHoras(cargaTotal, aulas) {
  let planejado = 0, realizado = 0;
  for (const a of aulas || []) {
    if (a.realizada) realizado += Number(a.horas_realizadas) || 0;
    else planejado += Number(a.horas_planejadas) || 0;
  }
  const carga = Number(cargaTotal) || 0;
  return {
    carga: arred(carga),
    planejado: arred(planejado),
    realizado: arred(realizado),
    aPlanejar: arred(Math.max(0, carga - planejado - realizado)),
    excedeu: arred(planejado + realizado) > arred(carga),
  };
}

// Totais por instrutor (planejado/realizado/deslocamentos) — chave: instrutor_id
// (ou o nome, se a conta foi apagada e o id ficou nulo). Cada instrutor só soma
// as PRÓPRIAS linhas: nada de uma pessoa entra na conta de outra.
export function resumoPorInstrutor(aulas) {
  const mapa = new Map();
  for (const a of aulas || []) {
    const chave = a.instrutor_id || `nome:${a.instrutor_nome}`;
    if (!mapa.has(chave)) {
      mapa.set(chave, {
        instrutorId: a.instrutor_id || null, nome: a.instrutor_nome || '—',
        planejado: 0, realizado: 0, deslocPlanejado: 0, deslocRealizado: 0,
      });
    }
    const r = mapa.get(chave);
    if (a.realizada) {
      r.realizado += Number(a.horas_realizadas) || 0;
      r.deslocRealizado += Number(a.deslocamento_realizado) || 0;
    } else {
      r.planejado += Number(a.horas_planejadas) || 0;
      r.deslocPlanejado += Number(a.deslocamento_planejado) || 0;
    }
  }
  return [...mapa.values()].map(r => ({
    ...r, planejado: arred(r.planejado), realizado: arred(r.realizado),
    deslocPlanejado: arred(r.deslocPlanejado), deslocRealizado: arred(r.deslocRealizado),
  }));
}

// Monta as linhas de aula a criar: uma por (data, instrutor). Pula o que já
// existe (mesmo treinamento+data+instrutor) e devolve a lista de duplicadas pra
// a UI avisar — nunca duplica e nunca sobrescreve uma aula já existente.
//   participantes: [{ id, nome, horas, deslocamento }]  (deslocamento por pessoa)
export function montarLinhasAula({ treinamentoId, datas, participantes, existentes }) {
  const ja = new Set((existentes || []).map(a => `${a.data_iso}|${a.instrutor_id}`));
  const novas = [], duplicadas = [];
  for (const data of [...datas].sort()) {
    for (const p of participantes) {
      if (ja.has(`${data}|${p.id}`)) { duplicadas.push({ data_iso: data, instrutor_id: p.id, instrutor_nome: p.nome }); continue; }
      novas.push({
        treinamento_id: treinamentoId, data_iso: data, instrutor_id: p.id,
        horas_planejadas: p.horas, deslocamento_planejado: p.deslocamento || 0,
      });
    }
  }
  return { novas, duplicadas };
}

// Valida os participantes escolhidos pra um novo planejamento.
export function validarParticipantes(participantes) {
  if (!participantes || !participantes.length) return { ok: false, erro: 'Selecione ao menos um instrutor.' };
  for (const p of participantes) {
    const h = parseHoras(p.horas);
    if (!Number.isFinite(h) || h <= 0) return { ok: false, erro: `Informe as horas de ${p.nome} (maior que zero).` };
    const d = validarDeslocamento(p.deslocamento);
    if (!d.ok) return { ok: false, erro: `${p.nome}: ${d.erro}` };
  }
  return { ok: true };
}

// Mesma regra do trigger do banco: só sai da equipe quem não tem aula pendente.
export function aulasPendentesDoInstrutor(aulas, instrutorId) {
  return (aulas || []).filter(a => a.instrutor_id === instrutorId && !a.realizada);
}
export function podeRemoverInstrutor(aulas, instrutorId) {
  return aulasPendentesDoInstrutor(aulas, instrutorId).length === 0;
}

// Aviso ao concluir (informativo; nunca bloqueia nem aplica regra automática).
export function pendenciasConclusao(cargaTotal, aulas) {
  const r = resumoHoras(cargaTotal, aulas);
  const pend = (aulas || []).filter(a => !a.realizada);
  return {
    aulasPlanejadasPendentes: pend.length,
    horasPlanejadasPendentes: r.planejado,
    horasAPlanejar: r.aPlanejar,
    temPendencia: pend.length > 0 || r.aPlanejar > 0,
  };
}

// Agrupa aulas por data (para calendário/lista): { 'AAAA-MM-DD': [aula, ...] }.
export function agruparPorData(aulas) {
  const out = {};
  for (const a of aulas || []) (out[a.data_iso] ||= []).push(a);
  return out;
}

// Estado visual de uma data com aulas: 'realizada' | 'parcial' | 'atrasada' | 'planejada'.
export function estadoDoDia(aulasDoDia, hojeISO) {
  const total = aulasDoDia.length;
  const feitas = aulasDoDia.filter(a => a.realizada).length;
  if (feitas === total) return 'realizada';
  if (feitas > 0) return 'parcial';
  return aulasDoDia[0].data_iso < hojeISO ? 'atrasada' : 'planejada';
}

// Aulas de um instrutor (calendário individual): só as linhas DELE.
export function aulasDoInstrutor(aulas, instrutorId) {
  return (aulas || []).filter(a => a.instrutor_id === instrutorId);
}
