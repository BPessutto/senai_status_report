// Meu Dashboard — cálculos PUROS (sem DOM, sem Supabase), testáveis sozinhos:
// node --test tests/meu-dashboard.test.mjs
//
// Tudo parte de UMA lista plana de "atendimentos" do consultor autenticado
// (montarAtendimentos). Cada linha é um atendimento isolado — vários no mesmo
// dia são somados, nunca sobrescritos e nunca tratados como conflito.
//
// Regras fixas (definidas pela unidade):
//  - 144h/mês = 100% de ocupação; meta = 80% (115,2h).
//  - Ocupação usa SÓ horas de atendimento. Deslocamento e compensação nunca entram.
//  - Realizado prevalece sobre planejado no mesmo registro (nada conta duas vezes).
//  - A ocupação não é limitada a 100%.
import { fatiaDaEntrada, participaDaEntrada } from './planejamento.js';
import { statusAtivo } from './treinamentos.js';

export const CAPACIDADE_MENSAL = 144;
export const META_OCUPACAO = 0.8;
export const META_MENSAL_HORAS = 115.2; // 144 x 80%
export const LIMITE_DESLOCAMENTO_DIA = 2; // lançamento adicional: até 2h por dia

export const MODALIDADES = [
  { id: 'BP', rotulo: 'B+P' },
  { id: 'MOVER', rotulo: 'MOVER' },
  { id: 'DIAGNOSTICO', rotulo: 'Diagnósticos' },
  { id: 'TREINAMENTO', rotulo: 'Treinamentos' },
];
export const modalidadeRotulo = (id) => (MODALIDADES.find(m => m.id === id) || { rotulo: id }).rotulo;

export const arred = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => Number(v) || 0;
const pad = (n) => String(n).padStart(2, '0');

// ---------- datas (ISO em UTC, sem deriva de fuso) ----------
export function ultimoDiaDoMes(ano, mes) { return new Date(Date.UTC(ano, mes, 0)).getUTCDate(); } // mes 1..12
export function inicioDoMes(ano, mes) { return `${ano}-${pad(mes)}-01`; }
export function fimDoMes(ano, mes) { return `${ano}-${pad(mes)}-${pad(ultimoDiaDoMes(ano, mes))}`; }
function addDias(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
function diaDaSemana(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }

// 'encerrado' (mês já passou) | 'atual' | 'futuro'
export function statusDoMes(ano, mes, hoje) {
  const ref = `${ano}-${pad(mes)}`, atual = hoje.slice(0, 7);
  return ref < atual ? 'encerrado' : (ref === atual ? 'atual' : 'futuro');
}

// ---------- 0) capacidade ajustada por férias ----------
// Férias NÃO são horas trabalhadas: só reduzem a CAPACIDADE do mês, proporcionalmente
// aos dias úteis (segunda a sexta):
//     capacidade ajustada = 144 x (dias úteis disponíveis / dias úteis do mês)
// Feriados (nacionais, estaduais, municipais) NÃO são considerados nesta versão.
// Todas as datas são strings ISO 'AAAA-MM-DD' (DATE do Postgres), tratadas em UTC
// só para calcular o dia da semana — nunca viram horário local (sem deriva de fuso).
const ehDiaUtil = (iso) => { const d = diaDaSemana(iso); return d >= 1 && d <= 5; };

// Dias corridos de um intervalo inclusivo (fim >= início).
export function diasCorridosNoIntervalo(iniISO, fimISO) {
  const [y1, m1, d1] = iniISO.split('-').map(Number), [y2, m2, d2] = fimISO.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000) + 1;
}
// Dias úteis (seg-sex) de um intervalo inclusivo. Intervalo inválido = 0.
export function diasUteisNoIntervalo(iniISO, fimISO) {
  if (!iniISO || !fimISO || fimISO < iniISO) return 0;
  let n = 0;
  for (let d = iniISO; d <= fimISO; d = addDias(d, 1)) if (ehDiaUtil(d)) n++;
  return n;
}
export function diasUteisDoMes(ano, mes) { return diasUteisNoIntervalo(inicioDoMes(ano, mes), fimDoMes(ano, mes)); }

// Períodos de férias cadastrados: [{ data_inicio, data_fim, ... }]. Um dia coberto por
// mais de um período (o banco impede, mas aqui também) é descontado UMA vez só.
const periodosFerias = (ferias) => (ferias || []).filter(f => f && f.data_inicio && f.data_fim && f.data_fim >= f.data_inicio);
export function diaEmFerias(ferias, iso) { return periodosFerias(ferias).some(f => iso >= f.data_inicio && iso <= f.data_fim); }
export function diasUteisFeriasNoMes(ferias, ano, mes) {
  const fim = fimDoMes(ano, mes);
  let n = 0;
  for (let d = inicioDoMes(ano, mes); d <= fim; d = addDias(d, 1)) if (ehDiaUtil(d) && diaEmFerias(ferias, d)) n++;
  return n;
}
// Capacidade do mês. `capacidade` (valor exato, usado nas contas) e os campos
// arredondados exibidos. Sem dias úteis disponíveis: capacidade 0 e `semCapacidade`.
export function capacidadeDoMes(ferias, ano, mes) {
  const uteis = diasUteisDoMes(ano, mes), diasFerias = Math.min(uteis, diasUteisFeriasNoMes(ferias, ano, mes));
  const disponiveis = uteis - diasFerias;
  const exata = uteis > 0 ? CAPACIDADE_MENSAL * disponiveis / uteis : 0;
  return {
    original: CAPACIDADE_MENSAL, diasUteisMes: uteis, diasUteisFerias: diasFerias, diasUteisDisponiveis: disponiveis,
    exata, capacidade: arred(exata), descontada: arred(CAPACIDADE_MENSAL - exata),
    meta: arred(exata * META_OCUPACAO), semCapacidade: !(exata > 0),
  };
}
// Verificação de um período novo/editado contra os existentes (o banco também
// impede a sobreposição; aqui é só para avisar antes e com mensagem clara).
export function validarPeriodoFerias({ data_inicio, data_fim }, existentes = [], ignorarId = null) {
  const dataOk = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
  if (!data_inicio) return 'Informe a data inicial.';
  if (!data_fim) return 'Informe a data final.';
  if (!dataOk(data_inicio) || !dataOk(data_fim)) return 'Data inválida.';
  if (data_fim < data_inicio) return 'A data final não pode ser anterior à data inicial.';
  const conflito = periodosFerias(existentes).find(f => f.id !== ignorarId && f.data_inicio <= data_fim && f.data_fim >= data_inicio);
  if (conflito) return `Este período se sobrepõe a outro já cadastrado (${conflito.data_inicio.split('-').reverse().join('/')} a ${conflito.data_fim.split('-').reverse().join('/')}).`;
  return null;
}
// Atendimentos (realizados ou planejados) em dias de férias: NÃO bloqueia nada,
// só devolve a lista para sinalizar a inconsistência no dashboard.
export function atendimentosEmFerias(atend, ferias) {
  return atend.filter(a => (a.estado === 'realizado' || a.estado === 'planejado') && a.horas > 0 && diaEmFerias(ferias, a.dataISO));
}
export function proximasFerias(ferias, hoje) {
  return periodosFerias(ferias).filter(f => f.data_fim >= hoje).sort((a, b) => a.data_inicio.localeCompare(b.data_inicio))[0] || null;
}

// ---------- 1) lista plana de atendimentos ----------
// estado: 'realizado' | 'planejado' (data >= hoje, ainda não realizado) |
//         'atrasado' (planejado com data passada e sem registro — NÃO conta como
//         horas comprometidas: não dá pra afirmar que ainda vai acontecer).
// Campos: id, dataISO, modalidade, empresa, atendimento, estado, horas (do estado),
//         horasPlanejadas (informativo; nunca somado junto com o realizado),
//         deslocamento (do estado), geraBanco (deslocamento realizado de assessoria).
export function montarAtendimentos({ userId, assessorias = [], diagnosticos = [], aulas = [], treinamentos = [], hoje }) {
  const out = [];
  const estadoPlanejado = (dataISO) => (dataISO >= hoje ? 'planejado' : 'atrasado');

  for (const a of assessorias) {
    const d = a.data || {};
    const visitas = Array.isArray(d.visitas) ? d.visitas : [];
    const planejadas = Array.isArray(d.visitasPlanejadas) ? d.visitasPlanejadas : [];
    const modalidade = a.programa === 'MOVER' ? 'MOVER' : 'BP';
    const base = { modalidade, empresa: a.cliente_nome || '—', atendimento: a.nome || '—' };
    const datasRealizadas = new Set(visitas.map(v => v.dataISO)); // qualquer visita do dia na assessoria

    visitas.forEach((v, i) => {
      if (!participaDaEntrada(v, userId, a.owner_id)) return;
      const horas = arred(fatiaDaEntrada(v, userId, a.owner_id));
      const pl = planejadas.find(p => p.dataISO === v.dataISO);
      const desloc = arred(v.deslocamentoHoras);
      out.push({
        ...base, id: `a:${a.id}:v:${v.id || i}`, dataISO: v.dataISO, estado: 'realizado',
        horas, horasPlanejadas: pl ? arred(fatiaDaEntrada(pl, userId, a.owner_id)) : 0,
        deslocamento: desloc, geraBanco: desloc > 0,
      });
    });
    // Planejamento só de assessoria ATIVA (arquivar tira o trabalho futuro) e só
    // onde ainda não há visita realizada na data: a entrada planejada não é
    // apagada ao registrar a visita, então somar as duas contaria em dobro.
    if (a.ativo !== false) {
      planejadas.forEach((p, i) => {
        if (datasRealizadas.has(p.dataISO)) return;
        if (!participaDaEntrada(p, userId, a.owner_id)) return;
        const horas = arred(fatiaDaEntrada(p, userId, a.owner_id));
        out.push({
          ...base, id: `a:${a.id}:p:${p.id || i}`, dataISO: p.dataISO, estado: estadoPlanejado(p.dataISO),
          horas, horasPlanejadas: horas, deslocamento: arred(p.deslocamentoHoras), geraBanco: false,
          // Só assessoria entra na previsão de banco (treinamento e diagnóstico não geram banco).
          bancoPrevisto: arred(p.deslocamentoHoras) > 0,
        });
      });
    }
  }

  // Diagnóstico: consolidado = realizado; ativo = planejado (mesma regra do gestor).
  // Sempre pela data de início, nunca pela data da consolidação.
  for (const dg of diagnosticos) {
    if (dg.tipo && dg.tipo !== 'diagnostico') continue;
    if (!dg.data_inicio) continue;
    const horas = arred(dg.horas);
    const real = dg.status === 'consolidado';
    out.push({
      id: `d:${dg.id}`, dataISO: dg.data_inicio, modalidade: 'DIAGNOSTICO', empresa: dg.empresa_nome || '—',
      atendimento: 'Diagnóstico' + (dg.programa ? ` ${dg.programa}` : ''),
      estado: real ? 'realizado' : estadoPlanejado(dg.data_inicio),
      horas, horasPlanejadas: horas, deslocamento: 0, geraBanco: false,
    });
  }

  // Treinamento: uma linha de aula por (treinamento, data, instrutor) — só as
  // MINHAS. horas_planejadas e horas_realizadas vivem na mesma linha, então
  // nunca há dupla contagem. Carga pedagógica do curso não entra: só as horas
  // operacionais do instrutor. Aula planejada de treinamento cancelado/concluído
  // não é compromisso futuro e fica de fora.
  const trein = new Map(treinamentos.map(t => [t.id, t]));
  for (const au of aulas) {
    if (au.instrutor_id !== userId) continue;
    const t = trein.get(au.treinamento_id) || {};
    const base = { modalidade: 'TREINAMENTO', empresa: t.empresa_nome || '—', atendimento: t.nome || '—' };
    if (au.realizada) {
      out.push({
        ...base, id: `t:${au.id}`, dataISO: au.data_iso, estado: 'realizado',
        horas: arred(au.horas_realizadas), horasPlanejadas: arred(au.horas_planejadas),
        deslocamento: arred(au.deslocamento_realizado), geraBanco: false,
      });
    } else if (statusAtivo(t.status)) {
      out.push({
        ...base, id: `t:${au.id}`, dataISO: au.data_iso, estado: estadoPlanejado(au.data_iso),
        horas: arred(au.horas_planejadas), horasPlanejadas: arred(au.horas_planejadas),
        deslocamento: arred(au.deslocamento_planejado), geraBanco: false,
      });
    }
  }
  return out.sort((x, y) => x.dataISO.localeCompare(y.dataISO) || x.modalidade.localeCompare(y.modalidade));
}

// ---------- 2) agregação de um período ----------
export function noPeriodo(atend, inicio, fim) { return atend.filter(a => a.dataISO >= inicio && a.dataISO <= fim); }

export function resumoPeriodo(atend, inicio, fim, capacidade) {
  let realizado = 0, planejado = 0, atrasado = 0, deslocReal = 0, deslocPlan = 0, nReal = 0, nPlan = 0;
  for (const a of noPeriodo(atend, inicio, fim)) {
    if (a.estado === 'realizado') { realizado += a.horas; deslocReal += a.deslocamento; nReal++; }
    else if (a.estado === 'planejado') { planejado += a.horas; deslocPlan += a.deslocamento; nPlan++; }
    else atrasado += a.horas;
  }
  const meta = arred(capacidade * META_OCUPACAO);
  const r = {
    capacidade: arred(capacidade), meta,
    realizado: arred(realizado), planejado: arred(planejado), atrasado: arred(atrasado),
    comprometido: arred(realizado + planejado),
    // Capacidade 0 (mês todo de férias): ocupação é N/A (null) — nunca 0% nem divisão por zero.
    ocupRealizada: capacidade > 0 ? arred(realizado / capacidade * 100) : null,
    ocupComprometida: capacidade > 0 ? arred((realizado + planejado) / capacidade * 100) : null,
    semCapacidade: !(capacidade > 0),
    restanteMeta: arred(Math.max(0, meta - realizado)),
    restanteMetaComprometido: arred(Math.max(0, meta - realizado - planejado)),
    deslocRealizado: arred(deslocReal), deslocPlanejado: arred(deslocPlan),
    nRealizados: nReal, nPlanejados: nPlan,
    deslocamentosRealizados: noPeriodo(atend, inicio, fim).filter(a => a.estado === 'realizado' && a.deslocamento > 0).length,
    deslocamentosPlanejados: noPeriodo(atend, inicio, fim).filter(a => a.estado === 'planejado' && a.deslocamento > 0).length,
  };
  r.atingiuMeta = capacidade > 0 ? r.realizado >= meta : null; // null = N/A
  return r;
}

export function resumoMes(atend, ano, mes, hoje, ferias = []) {
  const c = capacidadeDoMes(ferias, ano, mes);
  return {
    ano, mes, status: statusDoMes(ano, mes, hoje), ...resumoPeriodo(atend, inicioDoMes(ano, mes), fimDoMes(ano, mes), c.exata),
    capacidadeOriginal: c.original, diasUteisMes: c.diasUteisMes, diasUteisFerias: c.diasUteisFerias,
    capacidadeDescontada: c.descontada, comFerias: c.diasUteisFerias > 0,
  };
}

// Ano: 12 meses + totais. A capacidade anual é a SOMA das capacidades ajustadas dos
// 12 meses (1.728h sem férias). "Ocupação anual" = realizado do ano / capacidade
// anual ajustada. O desempenho frente à meta (acumulado) só é medido nos meses
// ENCERRADOS e COM capacidade, para não misturar o mês em curso, os futuros ou
// meses inteiros de férias com o realizado.
export function resumoAno(atend, ano, hoje, ferias = []) {
  const meses = Array.from({ length: 12 }, (_, i) => resumoMes(atend, ano, i + 1, hoje, ferias));
  const capExata = Array.from({ length: 12 }, (_, i) => capacidadeDoMes(ferias, ano, i + 1).exata).reduce((s, x) => s + x, 0);
  const total = resumoPeriodo(atend, `${ano}-01-01`, `${ano}-12-31`, capExata);
  const diasFerias = meses.reduce((s, m) => s + m.diasUteisFerias, 0);
  total.capacidadeOriginal = CAPACIDADE_MENSAL * 12; total.diasUteisFerias = diasFerias;
  total.capacidadeDescontada = arred(CAPACIDADE_MENSAL * 12 - capExata); total.comFerias = diasFerias > 0;
  const encerrados = meses.filter(m => m.status === 'encerrado');
  const avaliados = encerrados.filter(m => !m.semCapacidade);
  const realizadoAv = arred(avaliados.reduce((s, m) => s + m.realizado, 0));
  const capAv = avaliados.reduce((s, m) => s + m.capacidade, 0);
  return {
    ano, meses, total,
    mesesEncerrados: encerrados.length,
    mesesAvaliados: avaliados.length, // encerrados e com capacidade disponível
    mesesNaMeta: avaliados.filter(m => m.atingiuMeta).length,
    realizadoMesesEncerrados: realizadoAv,
    ocupMesesEncerrados: capAv > 0 ? arred(realizadoAv / capAv * 100) : null,
  };
}

// ---------- 3) semanas do mês (segunda a domingo, recortadas pelo mês) ----------
export function semanasDoMes(ano, mes) {
  const ini = inicioDoMes(ano, mes), fim = fimDoMes(ano, mes);
  const semanas = [];
  let cursor = ini;
  while (cursor <= fim) {
    const dow = diaDaSemana(cursor); // 0=dom
    const ateDomingo = dow === 0 ? 0 : 7 - dow;
    let f = addDias(cursor, ateDomingo);
    if (f > fim) f = fim;
    semanas.push({ n: semanas.length + 1, inicio: cursor, fim: f });
    cursor = addDias(f, 1);
  }
  return semanas;
}
export function porSemana(atend, ano, mes) {
  return semanasDoMes(ano, mes).map(s => {
    const r = resumoPeriodo(atend, s.inicio, s.fim, CAPACIDADE_MENSAL / 4);
    return { ...s, realizado: r.realizado, planejado: r.planejado, atrasado: r.atrasado };
  });
}

// ---------- 4) modalidades ----------
export function porModalidade(atend, inicio, fim) {
  const lista = noPeriodo(atend, inicio, fim).filter(a => a.estado === 'realizado');
  const total = arred(lista.reduce((s, a) => s + a.horas, 0));
  const plan = noPeriodo(atend, inicio, fim).filter(a => a.estado === 'planejado');
  return MODALIDADES.map(m => {
    const horas = arred(lista.filter(a => a.modalidade === m.id).reduce((s, a) => s + a.horas, 0));
    return {
      id: m.id, rotulo: m.rotulo, horas,
      planejadas: arred(plan.filter(a => a.modalidade === m.id).reduce((s, a) => s + a.horas, 0)),
      atendimentos: lista.filter(a => a.modalidade === m.id).length,
      pct: total > 0 ? arred(horas / total * 100) : 0,
    };
  });
}

// ---------- 5) banco de horas (modelo ATUAL do sistema, sem regra nova) ----------
// Gerado = deslocamento REALIZADO das visitas de assessoria em que participei
// (mesma conta do painel/gestor). Compensado = compensacoes.horas (padrão 8h,
// uma por dia). Treinamentos NÃO geram banco (decisão do módulo — ver CLAUDE.md).
// Nada é zerado na virada do mês e nada é transportado automaticamente:
// "pendente do mês" = gerado - compensado do próprio mês; se compensou mais do
// que gerou, o excedente fica registrado como tal (pode estar quitando mês anterior).
// ---------- banco de horas: gerado, previsto, compensado e projetado ----------
// Compensação: 'REALIZADA' (efetivamente usada) ou 'PLANEJADA'. Linha SEM status (histórico
// anterior à migration) = REALIZADA, que sempre foi o significado de cada registro.
export const compPlanejada = (c) => !!c && c.status === 'PLANEJADA';
export const compRealizada = (c) => !!c && c.status !== 'PLANEJADA';
const horasComp = (c) => num(c.horas) || 8;

// PREVISÃO de banco (ESTIMATIVA, nunca banco confirmado): deslocamento PLANEJADO futuro de
// assessorias em que participo. O sistema guarda só `deslocamentoHoras` (total) e não
// distingue "horas adicionais elegíveis" do deslocamento total; a hipótese é tratar o
// deslocamento planejado como elegível, sob o limite de 2h/dia de geração, que é CONJUNTO
// (todas as assessorias do dia + o que já foi realizado no dia):
//     previsto do dia = min( max(0, 2h − deslocamento já realizado no dia), soma planejada do dia )
// Não entra: visita já realizada (a entrada planejada daquela data é descartada em
// montarAtendimentos, então nada conta como planejado e realizado ao mesmo tempo),
// planejado atrasado (data passada sem registro), assessoria arquivada, treinamento,
// diagnóstico e deslocamento de outros consultores.
export function bancoPrevistoPorDia(atend, inicio, fim) {
  const plan = new Map(), real = new Map();
  noPeriodo(atend, inicio, fim).forEach(a => {
    if (a.estado === 'planejado' && a.bancoPrevisto) plan.set(a.dataISO, arred((plan.get(a.dataISO) || 0) + a.deslocamento));
    else if (a.estado === 'realizado' && a.geraBanco) real.set(a.dataISO, arred((real.get(a.dataISO) || 0) + a.deslocamento));
  });
  return [...plan].map(([dataISO, total]) => {
    const jaGerado = real.get(dataISO) || 0;
    return { dataISO, total, jaGerado, previsto: arred(Math.min(Math.max(0, LIMITE_DESLOCAMENTO_DIA - jaGerado), total)) };
  }).sort((x, y) => x.dataISO.localeCompare(y.dataISO));
}
export function bancoPrevistoNoPeriodo(atend, inicio, fim) {
  return arred(bancoPrevistoPorDia(atend, inicio, fim).reduce((t, d) => t + d.previsto, 0));
}

// Quatro grandezas por mês, nunca misturadas:
//   planejado  = banco futuro previsto (estimativa)        gerado     = banco efetivamente gerado
//   compPlan   = compensações PLANEJADAS                   compensado = compensações REALIZADAS
// Saldo EFETIVO   = gerado − compensado (só o realizado; é o `saldo`/`pendente` de sempre).
// Saldo PROJETADO = (gerado + planejado) − (compensado + compPlan) — pode ser negativo
//                   (excesso de compensação planejada); nada é escondido nem zerado.
// "Falta planejar" = max(0, banco projetado − compensação projetada).
// Nada é transportado entre meses; pendência em mês encerrado é só sinalizada.
export function bancoMensal(atend, compensacoes, ano, hoje) {
  const reais = compensacoes.filter(compRealizada), plans = compensacoes.filter(compPlanejada);
  const soma = (lista, ini, fim) => arred(lista.filter(c => c.data_iso >= ini && c.data_iso <= fim).reduce((t, c) => t + horasComp(c), 0));
  const meses = Array.from({ length: 12 }, (_, i) => {
    const mes = i + 1, ini = inicioDoMes(ano, mes), fim = fimDoMes(ano, mes);
    const gerado = arred(noPeriodo(atend, ini, fim).filter(a => a.geraBanco).reduce((t, a) => t + a.deslocamento, 0));
    const compensado = soma(reais, ini, fim), compPlan = soma(plans, ini, fim);
    const planejado = bancoPrevistoNoPeriodo(atend, ini, fim); // previsão: NUNCA entra no saldo efetivo
    const saldo = arred(gerado - compensado);
    const bancoProjetado = arred(gerado + planejado), compProjetada = arred(compensado + compPlan);
    const saldoProjetado = arred(bancoProjetado - compProjetada);
    const status = statusDoMes(ano, mes, hoje);
    return { mes, status, planejado, gerado, compPlan, compensado, saldo, pendente: Math.max(0, saldo), excedenteCompensado: Math.max(0, -saldo),
      bancoProjetado, compProjetada, saldoProjetado, faltaPlanejar: Math.max(0, saldoProjetado), excessoPlanejado: Math.max(0, -saldoProjetado),
      pendenciaEmMesEncerrado: status === 'encerrado' && saldo > 0 };
  });
  const tot = (k) => arred(meses.reduce((t, m) => t + m[k], 0));
  return {
    meses,
    planejado: tot('planejado'), gerado: tot('gerado'), compPlan: tot('compPlan'), compensado: tot('compensado'),
    pendente: tot('pendente'), mesesComPendencia: meses.filter(m => m.pendenciaEmMesEncerrado).length,
  };
}
// Saldo acumulado de todo o histórico — mesma fórmula do painel.html.
export function bancoAcumulado(atend, compensacoes) {
  const gerado = arred(atend.filter(a => a.geraBanco).reduce((s, a) => s + a.deslocamento, 0));
  const compensado = arred(compensacoes.filter(compRealizada).reduce((s, c) => s + horasComp(c), 0)); // planejada não reduz o saldo efetivo
  return { gerado, compensado, saldo: arred(Math.max(0, gerado - compensado)) };
}
// Dias em que o deslocamento lançado passa do limite de 2h/dia (dado a conferir).
export function diasAcimaDoLimite(atend, inicio, fim) {
  const porDia = new Map();
  noPeriodo(atend, inicio, fim).filter(a => a.estado === 'realizado' && a.deslocamento > 0)
    .forEach(a => porDia.set(a.dataISO, arred((porDia.get(a.dataISO) || 0) + a.deslocamento)));
  return [...porDia].filter(([, h]) => h > LIMITE_DESLOCAMENTO_DIA).map(([dataISO, horas]) => ({ dataISO, horas }));
}

// ---------- 6) resumo por atendimento (relatório impresso) ----------
export function resumoPorAtendimento(atend, inicio, fim) {
  const mapa = new Map();
  noPeriodo(atend, inicio, fim).filter(a => a.estado === 'realizado').forEach(a => {
    const k = `${a.modalidade}|${a.empresa}|${a.atendimento}`;
    const r = mapa.get(k) || { modalidade: a.modalidade, empresa: a.empresa, atendimento: a.atendimento, horas: 0, registros: 0, desloc: 0 };
    r.horas = arred(r.horas + a.horas); r.registros++; r.desloc = arred(r.desloc + a.deslocamento);
    mapa.set(k, r);
  });
  return [...mapa.values()].sort((x, y) => y.horas - x.horas || x.empresa.localeCompare(y.empresa));
}

// ---------- 7) texto automático (determinístico, só com números reais) ----------
export const fmtH = (n) => `${arred(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}h`;
export const fmtPct = (n) => (n == null ? 'N/A' : `${(Math.round(num(n) * 10) / 10).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);

export function resumoTextoMensal({ rotuloMes, r, modalidades, banco }) {
  const frases = [];
  if (r.comFerias) {
    frases.push(r.semCapacidade
      ? `Em ${rotuloMes} todos os ${r.diasUteisMes} dias úteis estão em férias: sem capacidade disponível (ocupação N/A).`
      : `Férias: ${r.diasUteisFerias} de ${r.diasUteisMes} dias úteis no mês.`);
  }
  if (r.realizado === 0 && r.planejado === 0) {
    frases.push(`Em ${rotuloMes} não há atendimento realizado nem planejado registrado.`);
  } else if (r.semCapacidade) {
    frases.push(`Foram registradas ${fmtH(r.realizado)} realizadas e ${fmtH(r.planejado)} planejadas em mês sem capacidade (conferir os registros).`);
  } else {
    const dif = arred(r.realizado - r.meta);
    frases.push(`Em ${rotuloMes} foram realizadas ${fmtH(r.realizado)} de atendimento (${fmtPct(r.ocupRealizada)} da capacidade de ${fmtH(r.capacidade)}), `
      + (dif >= 0 ? `${fmtH(dif)} acima` : `${fmtH(-dif)} abaixo`) + ` da meta de 80% (${fmtH(r.meta)}).`);
    if (r.planejado > 0) frases.push(`Há ${fmtH(r.planejado)} planejadas ainda não realizadas, que levam a ocupação comprometida a ${fmtPct(r.ocupComprometida)}.`);
    if (r.atrasado > 0) frases.push(`${fmtH(r.atrasado)} estavam planejadas para datas já passadas e não têm registro de realização (não somadas).`);
    const top = [...modalidades].filter(m => m.horas > 0).sort((a, b) => b.horas - a.horas)[0];
    if (top) frases.push(`Modalidade com mais horas: ${top.rotulo} (${fmtH(top.horas)}, ${fmtPct(top.pct)} do realizado).`);
  }
  frases.push(`Deslocamento: ${fmtH(r.deslocRealizado)} (fora do cálculo de ocupação).`);
  frases.push(`Banco de horas: ${fmtH(banco.gerado)} geradas, ${fmtH(banco.compensado)} compensadas; `
    + (banco.pendente > 0 ? `${fmtH(banco.pendente)} pendentes no mês.` : 'sem pendência no mês.'));
  if (banco.planejado > 0 || banco.compPlan > 0) {
    frases.push(`Previsão (estimativa): ${fmtH(banco.planejado)} de banco a gerar e ${fmtH(banco.compPlan)} de compensação planejada; saldo projetado ${fmtH(banco.saldoProjetado)}`
      + (banco.faltaPlanejar > 0 ? ` (faltam planejar ${fmtH(banco.faltaPlanejar)}).` : (banco.excessoPlanejado > 0 ? ` (excesso de ${fmtH(banco.excessoPlanejado)} em compensação planejada).` : ').')));
  }
  return frases;
}

export function resumoTextoAnual({ ano, a, modalidades, banco }) {
  const t = a.total, frases = [];
  if (t.realizado === 0 && t.planejado === 0) return [`Em ${ano} não há atendimento realizado nem planejado registrado.`];
  frases.push(`Em ${ano} foram realizadas ${fmtH(t.realizado)} de atendimento, ${fmtPct(t.ocupRealizada)} da capacidade anual de ${fmtH(t.capacidade)} (meta ${fmtH(t.meta)}).`);
  if (t.comFerias) frases.push(`Férias: ${t.diasUteisFerias} dias úteis no ano.`);
  if (a.mesesAvaliados > 0) {
    frases.push(`${a.mesesNaMeta} de ${a.mesesAvaliados} mês(es) encerrado(s) com capacidade atingiram a meta de 80%; nos meses encerrados a ocupação foi ${fmtPct(a.ocupMesesEncerrados)}.`);
  } else frases.push('Nenhum mês do ano está encerrado ainda; o realizado não é comparável à meta.');
  if (t.planejado > 0) frases.push(`Há ${fmtH(t.planejado)} planejadas ainda não realizadas (ocupação comprometida do ano: ${fmtPct(t.ocupComprometida)}).`);
  const top = [...modalidades].filter(m => m.horas > 0).sort((x, y) => y.horas - x.horas)[0];
  if (top) frases.push(`Modalidade com mais horas: ${top.rotulo} (${fmtH(top.horas)}, ${fmtPct(top.pct)}).`);
  frases.push(`Deslocamento no ano: ${fmtH(t.deslocRealizado)} (fora da ocupação). Banco de horas: ${fmtH(banco.gerado)} geradas, ${fmtH(banco.compensado)} compensadas`
    + (banco.mesesComPendencia > 0 ? `; ${banco.mesesComPendencia} mês(es) encerrado(s) com pendência.` : '; sem pendência em meses encerrados.'));
  return frases;
}
