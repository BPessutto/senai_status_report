// Lógica pura do planejamento de visitas (sem DOM, sem Supabase), usada por
// dashboard.html — separada pra poder ser testada sozinha. Vale igual para B+P
// e MOVER: nada aqui conhece etapas, porte ou carga contratada.
//
// Modelo (já existente, não mudou): cada entrada de state.visitasPlanejadas é
// { id, dataISO, horas, deslocamentoHoras?, participantes?, etapaId? }.
// - `horas` é SEMPRE o total consumido da carga no dia (= soma de
//   participantes[].horas quando há participantes). Dois consultores com 8h
//   cada = 1 visita, 16h consumidas.
// - `participantes` é [{consultorId, nome, horas}]; ausente = 100% do dono.
// - `etapaId` é opcional e só informativo (pré-seleciona a etapa ao registrar
//   a visita real); nenhum cálculo de horas/previsão lê esse campo.

const arred2 = n => Math.round(Number(n) * 100) / 100;

// Fatia de um consultor numa entrada (visita realizada ou planejada). Mesma
// regra do painel/gestor: com participantes[] é só a parte dele; sem, a
// entrada inteira é do dono da assessoria.
export function fatiaDaEntrada(entrada, consultorId, ownerId) {
  if (Array.isArray(entrada.participantes)) {
    const p = entrada.participantes.find(x => x.consultorId === consultorId);
    return p ? Number(p.horas || 0) : 0;
  }
  return consultorId === ownerId ? Number(entrada.horasNoDia ?? entrada.horas ?? 0) : 0;
}

// Consultores efetivamente atribuídos às entradas (visitas realizadas ou
// planejadas) de UMA data de UMA assessoria — usado nos tooltips do calendário.
// Com participantes[]: um item por consultor (nome = snapshot gravado na
// visita; se faltar, `nomeDe(id)`), com as horas dele. Sem participantes[] a
// entrada é 100% do dono (mesma regra de fatiaDaEntrada). Vários itens do
// mesmo consultor na data somam; as horas de um consultor nunca entram na
// conta de outro. Sem ninguém atribuível devolve [] ("a definir").
export function consultoresDaData(entradas, ownerId, nomeDe) {
  const porId = new Map();
  const add = (id, nome, horas) => {
    if (!id && !nome) return;
    const chave = id || nome;
    const atual = porId.get(chave) || { consultorId: id || null, nome: '', horas: 0 };
    if (!atual.nome) atual.nome = nome || (id && nomeDe ? nomeDe(id) : '') || '';
    atual.horas = arred2(atual.horas + Number(horas || 0));
    porId.set(chave, atual);
  };
  for (const e of entradas || []) {
    if (Array.isArray(e.participantes) && e.participantes.length) {
      for (const p of e.participantes) add(p.consultorId, p.nome, p.horas);
    } else if (ownerId) {
      add(ownerId, null, e.horasNoDia ?? e.horas);
    }
  }
  return [...porId.values()].filter(c => c.nome);
}

// Texto da linha "Consultores:" do tooltip.
export function textoConsultores(lista) {
  if (!lista || !lista.length) return 'A definir';
  const fh = h => String(arred2(h)).replace('.', ',') + 'h';
  return lista.map(c => `${c.nome} (${fh(c.horas)})`).join(', ');
}

const fmtHoras = h => String(arred2(h)).replace('.', ',') + 'h';

// Deslocamento de UMA visita (campo deslocamentoHoras, nunca horas de
// atendimento). Ausente/inválido = 0.
export function deslocamentoDaEntrada(entrada) {
  const d = Number(entrada && entrada.deslocamentoHoras);
  return Number.isFinite(d) && d > 0 ? d : 0;
}

// Linhas de tooltip "Deslocamento" e "Consultores" para as visitas de uma data
// de uma assessoria. `tipo` = 'realizada' | 'planejada' (planejado é marcado
// como "previsto"). O deslocamento é por visita — cada consultor da visita
// faz o mesmo trajeto, então a data soma UMA vez por visita, nunca por
// consultor. Com mais de uma visita na data, cada uma aparece em linha
// própria (nenhuma é escondida) e o total do dia é a soma delas.
export function linhasTooltipVisitas(entradas, tipo, ownerId, nomeDe) {
  const lista = entradas || [];
  const sufixo = tipo === 'planejada' ? ' (previsto)' : '';
  const total = arred2(lista.reduce((s, e) => s + deslocamentoDaEntrada(e), 0));
  const linhas = [`Deslocamento por dia: ${fmtHoras(total)}${sufixo}`];
  if (lista.length <= 1) {
    linhas.push(`Consultores: ${textoConsultores(consultoresDaData(lista, ownerId, nomeDe))}`);
    return linhas;
  }
  linhas.push(`Visitas nesta data: ${lista.length}`);
  lista.forEach((e, i) => {
    linhas.push(`Visita ${i + 1}: ${textoConsultores(consultoresDaData([e], ownerId, nomeDe))} — deslocamento ${fmtHoras(deslocamentoDaEntrada(e))}${sufixo}`);
  });
  return linhas;
}

export function somaHoras(participantes) {
  return arred2((participantes || []).reduce((s, p) => s + Number(p.horas || 0), 0));
}

// Separa as datas selecionadas em: novas (livres, vão virar planejamento),
// removiveis (já têm planejamento e NÃO têm visita realizada) e realizadas
// (têm visita realizada — nunca entram em nenhuma operação).
export function classificarSelecao(state, selecionadas) {
  const realizadas = new Set((state.visitas || []).map(v => v.dataISO));
  const planejadas = new Set((state.visitasPlanejadas || []).map(p => p.dataISO));
  const out = { novas: [], removiveis: [], realizadas: [] };
  Array.from(selecionadas).sort().forEach(iso => {
    if (realizadas.has(iso)) out.realizadas.push(iso);
    else if (planejadas.has(iso)) out.removiveis.push(iso);
    else out.novas.push(iso);
  });
  return out;
}

// Cria uma entrada por data, todas com a mesma etapa/equipe/horas. Datas que
// já têm planejamento ou visita realizada são puladas (nunca duplica nem
// sobrescreve). `participantes` nulo = assessoria sem equipe (usa `horas`).
export function criarEntradasPlanejadas({ state, datas, etapaId, participantes, horas, deslocamentoHoras, novoId }) {
  const ocupadas = new Set([
    ...(state.visitasPlanejadas || []).map(p => p.dataISO),
    ...(state.visitas || []).map(v => v.dataISO)
  ]);
  const comEquipe = Array.isArray(participantes);
  const total = comEquipe ? somaHoras(participantes) : arred2(horas);
  const criadas = [];
  const puladas = [];
  Array.from(new Set(datas)).sort().forEach(iso => {
    if (ocupadas.has(iso)) { puladas.push(iso); return; }
    const entrada = { id: novoId(), dataISO: iso, horas: total };
    if (deslocamentoHoras) entrada.deslocamentoHoras = deslocamentoHoras;
    if (etapaId) entrada.etapaId = etapaId;
    // cópia por entrada: editar a equipe de uma data não pode alterar as outras
    if (comEquipe) entrada.participantes = participantes.map(p => ({ ...p }));
    criadas.push(entrada);
  });
  return { criadas, puladas };
}

// Remove SÓ planejamento ainda não realizado. Uma entrada cuja data já tem
// visita realizada fica intocada (é o que mantém a comparação planejado x
// realizado no calendário) — e state.visitas nem é lido além do Set de datas.
// `datas` null/undefined = todas. Devolve um array novo; não muta o state.
export function removerPlanejadasNaoRealizadas(state, datas) {
  const realizadas = new Set((state.visitas || []).map(v => v.dataISO));
  const alvo = datas ? new Set(datas) : null;
  const restantes = [];
  const removidas = [];
  (state.visitasPlanejadas || []).forEach(p => {
    const naAlvo = !alvo || alvo.has(p.dataISO);
    if (naAlvo && !realizadas.has(p.dataISO)) removidas.push(p);
    else restantes.push(p);
  });
  return { visitasPlanejadas: restantes, removidas };
}

// Planejado (ainda não realizado) e realizado por consultor. `opcoes` são os
// consultores da assessoria [{id, nome}]; quem aparecer só nos dados (ex.:
// consultor desvinculado depois) entra no fim, com o nome gravado na época.
export function resumoPorConsultor(state, opcoes, ownerId) {
  const linhas = new Map(opcoes.map(o => [o.id, { id: o.id, nome: o.nome, planejado: 0, realizado: 0 }]));
  const linha = (id, nome) => {
    if (!linhas.has(id)) linhas.set(id, { id, nome: nome || 'Consultor', planejado: 0, realizado: 0 });
    return linhas.get(id);
  };
  const realizadas = new Set((state.visitas || []).map(v => v.dataISO));
  const acumula = (entrada, campo) => {
    if (Array.isArray(entrada.participantes)) {
      entrada.participantes.forEach(p => { linha(p.consultorId, p.nome)[campo] += Number(p.horas || 0); });
    } else if (ownerId) {
      linha(ownerId)[campo] += Number(entrada.horasNoDia ?? entrada.horas ?? 0);
    }
  };
  (state.visitas || []).forEach(v => acumula(v, 'realizado'));
  (state.visitasPlanejadas || []).filter(p => !realizadas.has(p.dataISO)).forEach(p => acumula(p, 'planejado'));
  return Array.from(linhas.values()).map(l => ({ ...l, planejado: arred2(l.planejado), realizado: arred2(l.realizado) }));
}

// Totais de carga (mesma conta do resumo do planejamento no dashboard).
export function totaisPlanejamento(state, totalReal) {
  const realizadas = new Set((state.visitas || []).map(v => v.dataISO));
  const pendentes = (state.visitasPlanejadas || []).filter(p => !realizadas.has(p.dataISO));
  const planejado = arred2(pendentes.reduce((s, p) => s + Number(p.horas || 0), 0));
  return { planejado, visitasPendentes: pendentes.length, aPlanejar: Math.max(0, arred2(state.totalPrevisto - totalReal - planejado)) };
}

// O consultor participou desta entrada (visita realizada ou planejada)? Mesma
// regra do deslocamento no painel/gestor: com participantes[] só quem consta
// nela; sem (dado antigo), só o dono da assessoria. Deslocamento é por visita e
// cada participante recebe o valor integral (não dividido).
export function participaDaEntrada(entrada, consultorId, ownerId) {
  if (Array.isArray(entrada.participantes)) return entrada.participantes.some(p => p.consultorId === consultorId);
  return consultorId === ownerId;
}
