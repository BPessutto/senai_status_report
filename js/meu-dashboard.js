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
    capacidade, meta,
    realizado: arred(realizado), planejado: arred(planejado), atrasado: arred(atrasado),
    comprometido: arred(realizado + planejado),
    ocupRealizada: capacidade > 0 ? arred(realizado / capacidade * 100) : 0,
    ocupComprometida: capacidade > 0 ? arred((realizado + planejado) / capacidade * 100) : 0,
    restanteMeta: arred(Math.max(0, meta - realizado)),
    restanteMetaComprometido: arred(Math.max(0, meta - realizado - planejado)),
    deslocRealizado: arred(deslocReal), deslocPlanejado: arred(deslocPlan),
    nRealizados: nReal, nPlanejados: nPlan,
    deslocamentosRealizados: noPeriodo(atend, inicio, fim).filter(a => a.estado === 'realizado' && a.deslocamento > 0).length,
    deslocamentosPlanejados: noPeriodo(atend, inicio, fim).filter(a => a.estado === 'planejado' && a.deslocamento > 0).length,
  };
  r.atingiuMeta = r.realizado >= meta;
  return r;
}

export function resumoMes(atend, ano, mes, hoje) {
  return { ano, mes, status: statusDoMes(ano, mes, hoje), ...resumoPeriodo(atend, inicioDoMes(ano, mes), fimDoMes(ano, mes), CAPACIDADE_MENSAL) };
}

// Ano: 12 meses + totais. "Ocupação anual" usa a capacidade do ANO INTEIRO
// (12 x 144); o desempenho realizado é medido à parte só nos meses ENCERRADOS,
// para não misturar meses futuros (ou o mês ainda em curso) com o realizado.
export function resumoAno(atend, ano, hoje) {
  const meses = Array.from({ length: 12 }, (_, i) => resumoMes(atend, ano, i + 1, hoje));
  const total = resumoPeriodo(atend, `${ano}-01-01`, `${ano}-12-31`, CAPACIDADE_MENSAL * 12);
  const encerrados = meses.filter(m => m.status === 'encerrado');
  const realizadoEnc = arred(encerrados.reduce((s, m) => s + m.realizado, 0));
  const capEnc = CAPACIDADE_MENSAL * encerrados.length;
  return {
    ano, meses, total,
    mesesEncerrados: encerrados.length,
    mesesNaMeta: encerrados.filter(m => m.atingiuMeta).length,
    realizadoMesesEncerrados: realizadoEnc,
    ocupMesesEncerrados: capEnc > 0 ? arred(realizadoEnc / capEnc * 100) : null,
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
export function bancoMensal(atend, compensacoes, ano, hoje) {
  const meses = Array.from({ length: 12 }, (_, i) => {
    const mes = i + 1, ini = inicioDoMes(ano, mes), fim = fimDoMes(ano, mes);
    const gerado = arred(noPeriodo(atend, ini, fim).filter(a => a.geraBanco).reduce((s, a) => s + a.deslocamento, 0));
    const compensado = arred(compensacoes.filter(c => c.data_iso >= ini && c.data_iso <= fim).reduce((s, c) => s + (num(c.horas) || 8), 0));
    const saldo = arred(gerado - compensado);
    const status = statusDoMes(ano, mes, hoje);
    return { mes, status, gerado, compensado, saldo, pendente: Math.max(0, saldo), excedenteCompensado: Math.max(0, -saldo),
      pendenciaEmMesEncerrado: status === 'encerrado' && saldo > 0 };
  });
  return {
    meses,
    gerado: arred(meses.reduce((s, m) => s + m.gerado, 0)),
    compensado: arred(meses.reduce((s, m) => s + m.compensado, 0)),
    pendente: arred(meses.reduce((s, m) => s + m.pendente, 0)),
    mesesComPendencia: meses.filter(m => m.pendenciaEmMesEncerrado).length,
  };
}
// Saldo acumulado de todo o histórico — mesma fórmula do painel.html.
export function bancoAcumulado(atend, compensacoes) {
  const gerado = arred(atend.filter(a => a.geraBanco).reduce((s, a) => s + a.deslocamento, 0));
  const compensado = arred(compensacoes.reduce((s, c) => s + (num(c.horas) || 8), 0));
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
export const fmtPct = (n) => `${(Math.round(num(n) * 10) / 10).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

export function resumoTextoMensal({ rotuloMes, r, modalidades, banco }) {
  const frases = [];
  if (r.realizado === 0 && r.planejado === 0) {
    frases.push(`Em ${rotuloMes} não há atendimento realizado nem planejado registrado.`);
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
  return frases;
}

export function resumoTextoAnual({ ano, a, modalidades, banco }) {
  const t = a.total, frases = [];
  if (t.realizado === 0 && t.planejado === 0) return [`Em ${ano} não há atendimento realizado nem planejado registrado.`];
  frases.push(`Em ${ano} foram realizadas ${fmtH(t.realizado)} de atendimento, ${fmtPct(t.ocupRealizada)} da capacidade anual de ${fmtH(t.capacidade)} (meta ${fmtH(t.meta)}).`);
  if (a.mesesEncerrados > 0) {
    frases.push(`${a.mesesNaMeta} de ${a.mesesEncerrados} mês(es) encerrado(s) atingiram a meta de 80%; nos meses encerrados a ocupação foi ${fmtPct(a.ocupMesesEncerrados)}.`);
  } else frases.push('Nenhum mês do ano está encerrado ainda; o realizado não é comparável à meta.');
  if (t.planejado > 0) frases.push(`Há ${fmtH(t.planejado)} planejadas ainda não realizadas (ocupação comprometida do ano: ${fmtPct(t.ocupComprometida)}).`);
  const top = [...modalidades].filter(m => m.horas > 0).sort((x, y) => y.horas - x.horas)[0];
  if (top) frases.push(`Modalidade com mais horas: ${top.rotulo} (${fmtH(top.horas)}, ${fmtPct(top.pct)}).`);
  frases.push(`Deslocamento no ano: ${fmtH(t.deslocRealizado)} (fora da ocupação). Banco de horas: ${fmtH(banco.gerado)} geradas, ${fmtH(banco.compensado)} compensadas`
    + (banco.mesesComPendencia > 0 ? `; ${banco.mesesComPendencia} mês(es) encerrado(s) com pendência.` : '; sem pendência em meses encerrados.'));
  return frases;
}
