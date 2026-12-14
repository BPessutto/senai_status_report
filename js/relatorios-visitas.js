// Relatórios impressos de uma assessoria (A4 paisagem, várias páginas):
//   1) Relatório de visitas realizadas  2) Planejamento de visitas.
// Só leitura e sem DOM: recebe os dados que a tela já carregou e devolve HTML.
// Nada aqui grava, cria status ou altera planejamento/realização.
//
// Fontes (nenhum cadastro novo):
// - realizadas  = state.visitas[]           (horasNoDia, deslocamentoHoras, resumo[],
//                  etapaSnapshots, primaryEtapaId, participantes[])
// - planejadas  = state.visitasPlanejadas[] (horas, deslocamentoHoras, etapaId?, participantes[])
//
// Relação planejado × realizado (regra que o próprio sistema já usa em
// totaisPlanejamento/calendário): uma entrada planejada é "Realizada" quando
// existe visita realizada NA MESMA DATA. O sistema não guarda um vínculo
// explícito entre as duas — é só a data. Isto fica dito no rodapé do relatório.
// Sem registro e data anterior a hoje = "Atrasada"; o resto = "Planejada".
import { fmtDateBR } from './calendar-utils.js';
import { computeFasePrevisoes } from './stage-template.js';

const arred2 = n => Math.round(Number(n || 0) * 100) / 100;
export function fmtH(n) {
  const v = arred2(n);
  return String(v).replace('.', ',') + 'h';
}
export function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const horasDaEntrada = e => Number(e.horasNoDia ?? e.horas ?? 0);
const porData = (a, b) => a.dataISO.localeCompare(b.dataISO) || String(a.id).localeCompare(String(b.id));

export const PROGRAMAS = {
  BP: 'Brasil Mais Produtivo — B+P',
  MOVER: 'MOVER — HandsOn'
};

// ---------- nomes de etapa ----------
function etapaNome(state, id) {
  const e = (state.etapas || []).find(x => x.id === id);
  if (!e) return id || '—';
  const sem = String(e.nome || '').split('— ').slice(1).join('— ');
  return sem ? `${e.curto} — ${sem}` : (e.nome || e.curto || id);
}
function etapasDaVisita(state, v) {
  const snaps = v.etapaSnapshots || {};
  let ids = Object.keys(snaps);
  if (v.primaryEtapaId && ids.includes(v.primaryEtapaId)) ids = [v.primaryEtapaId, ...ids.filter(i => i !== v.primaryEtapaId)];
  if (!ids.length && v.primaryEtapaId) ids = [v.primaryEtapaId];
  if (!ids.length) return '—';
  if (ids.length === 1) return etapaNome(state, ids[0]);
  return ids.map(id => `${etapaNome(state, id)} (${fmtH(snaps[id] && snaps[id].horas)})`).join(' + ');
}

// Participações de uma entrada: uma por consultor (nunca somadas). Sem
// participantes[] a entrada inteira é do dono da assessoria.
function participacoes(entrada, ctx) {
  if (Array.isArray(entrada.participantes) && entrada.participantes.length) {
    return entrada.participantes.map(p => ({
      id: p.consultorId,
      nome: p.nome || ctx.nome(p.consultorId),
      horas: Number(p.horas || 0)
    }));
  }
  return [{ id: ctx.ownerId, nome: ctx.nome(ctx.ownerId), horas: horasDaEntrada(entrada) }];
}

// ---------- cálculo: realizadas ----------
export function calcularRealizadas(state, ctx) {
  const visitas = [...(state.visitas || [])].sort(porData);
  const grupos = visitas.map((v, i) => ({
    visita: v,
    ordem: i + 1,
    etapa: etapasDaVisita(state, v),
    desloc: Number(v.deslocamentoHoras || 0),
    horas: horasDaEntrada(v),
    parts: participacoes(v, ctx)
  }));
  const equipe = new Map();
  let divergencias = 0;
  grupos.forEach(g => {
    if (Array.isArray(g.visita.participantes) && Math.abs(g.parts.reduce((s, p) => s + p.horas, 0) - g.horas) > 0.01) divergencias++;
    g.parts.forEach(p => {
      if (!equipe.has(p.id)) equipe.set(p.id, { id: p.id, nome: p.nome, visitas: 0, horas: 0, desloc: 0 });
      const l = equipe.get(p.id);
      l.visitas += 1; l.horas += p.horas; l.desloc += g.desloc; // deslocamento integral por participante (regra do sistema)
    });
  });
  return {
    grupos,
    totais: {
      visitas: grupos.length,
      horas: arred2(grupos.reduce((s, g) => s + g.horas, 0)),
      desloc: arred2(grupos.reduce((s, g) => s + g.desloc, 0)), // uma vez por visita
      porConsultor: [...equipe.values()].map(l => ({ ...l, horas: arred2(l.horas), desloc: arred2(l.desloc) }))
    },
    periodo: grupos.length ? [grupos[0].visita.dataISO, grupos[grupos.length - 1].visita.dataISO] : null,
    divergencias
  };
}

// ---------- cálculo: planejamento ----------
export function situacaoPlanejada(p, realizadasSet, hojeISO) {
  if (realizadasSet.has(p.dataISO)) return 'Realizada';
  return p.dataISO < hojeISO ? 'Atrasada' : 'Planejada';
}
export function calcularPlanejamento(state, ctx) {
  const realizadasSet = new Set((state.visitas || []).map(v => v.dataISO));
  const visitaPorData = new Map();
  (state.visitas || []).forEach(v => { if (!visitaPorData.has(v.dataISO)) visitaPorData.set(v.dataISO, v); });
  const { tagPorData } = computeFasePrevisoes(state);
  const entradas = [...(state.visitasPlanejadas || [])].sort(porData);
  const grupos = entradas.map(p => {
    const situacao = situacaoPlanejada(p, realizadasSet, ctx.hojeISO);
    let etapa, estimada = false, idCurta = null;
    if (p.etapaId) { etapa = etapaNome(state, p.etapaId); idCurta = p.etapaId; }
    else if (situacao === 'Realizada') { const v = visitaPorData.get(p.dataISO); etapa = etapasDaVisita(state, v); idCurta = v.primaryEtapaId || Object.keys(v.etapaSnapshots || {})[0] || null; }
    else if (tagPorData[p.dataISO]) { etapa = etapaNome(state, tagPorData[p.dataISO]); estimada = true; idCurta = tagPorData[p.dataISO]; }
    else etapa = '—';
    const ref = idCurta && (state.etapas || []).find(x => x.id === idCurta);
    const etapaCurta = ref ? String(ref.curto || ref.id) : (idCurta || '');
    return { entrada: p, situacao, etapa, etapaCurta, estimada, desloc: Number(p.deslocamentoHoras || 0), horas: horasDaEntrada(p), parts: participacoes(p, ctx) };
  });
  const SIT = ['Realizada', 'Planejada', 'Atrasada'];
  const porSituacao = Object.fromEntries(SIT.map(s => [s, { visitas: 0, horas: 0, desloc: 0 }]));
  const equipe = new Map();
  grupos.forEach(g => {
    const s = porSituacao[g.situacao];
    s.visitas += 1; s.horas += g.horas; s.desloc += g.desloc;
    g.parts.forEach(p => {
      if (!equipe.has(p.id)) equipe.set(p.id, { id: p.id, nome: p.nome, total: 0, Realizada: 0, Planejada: 0, Atrasada: 0 });
      const l = equipe.get(p.id);
      l.total += p.horas; l[g.situacao] += p.horas;
    });
  });
  SIT.forEach(s => { const x = porSituacao[s]; x.horas = arred2(x.horas); x.desloc = arred2(x.desloc); });
  return {
    grupos,
    totais: {
      visitas: grupos.length,
      horas: arred2(grupos.reduce((s, g) => s + g.horas, 0)),
      desloc: arred2(grupos.reduce((s, g) => s + g.desloc, 0)),
      porSituacao,
      porConsultor: [...equipe.values()].map(l => ({ ...l, total: arred2(l.total), Realizada: arred2(l.Realizada), Planejada: arred2(l.Planejada), Atrasada: arred2(l.Atrasada) }))
    },
    periodo: grupos.length ? [grupos[0].entrada.dataISO, grupos[grupos.length - 1].entrada.dataISO] : null
  };
}


// ---------- gráficos (mesmos do relatório anterior: barras previsto × realizado e progresso por fase) ----------
const fmtPct = x => (x * 100).toFixed(1).replace('.', ',');
export function graficoBarrasFases(state) {
  const etapas = state.etapas || [];
  const w = 420, h = 190, padL = 34, padB = 26, padT = 14, padR = 8;
  const chartW = w - padL - padR, chartH = h - padT - padB;
  const maxVal = Math.max(...etapas.map(e => Number(e.prev) || 0), ...etapas.map(e => Number(e.real) || 0), 1) * 1.15;
  const n = Math.max(etapas.length, 1);
  const groupW = chartW / n, barW = groupW * 0.30, gap = groupW * 0.08;
  let grid = '', bars = '', labels = '';
  for (let i = 0; i <= 4; i++) {
    const val = (maxVal / 4) * i;
    const y = padT + chartH - (val / maxVal) * chartH;
    grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + chartW}" y2="${y.toFixed(1)}" stroke="#e5ebf3" stroke-width="1"/>`;
    grid += `<text x="${padL - 6}" y="${(y + 3).toFixed(1)}" font-size="8" fill="#64748b" text-anchor="end">${Math.round(val)}</text>`;
  }
  etapas.forEach((e, i) => {
    const gx = padL + i * groupW;
    const prevH = (Number(e.prev) / maxVal) * chartH, realH = (Number(e.real) / maxVal) * chartH;
    const xPrev = gx + gap, xReal = xPrev + barW + gap * 0.6;
    bars += `<rect x="${xPrev.toFixed(1)}" y="${(padT + chartH - prevH).toFixed(1)}" width="${barW.toFixed(1)}" height="${prevH.toFixed(1)}" fill="#d9e2ec"/>`;
    bars += `<rect x="${xReal.toFixed(1)}" y="${(padT + chartH - realH).toFixed(1)}" width="${barW.toFixed(1)}" height="${realH.toFixed(1)}" fill="#2f75b5"/>`;
    labels += `<text x="${(gx + groupW / 2).toFixed(1)}" y="${padT + chartH + 15}" font-size="9" fill="#17365d" text-anchor="middle" font-weight="700">${esc(String(e.curto || e.id).replace('Fase ', 'F'))}</text>`;
  });
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" xmlns="http://www.w3.org/2000/svg">${grid}
    <line x1="${padL}" y1="${padT + chartH}" x2="${padL + chartW}" y2="${padT + chartH}" stroke="#17365d" stroke-width="1.2"/>${bars}${labels}</svg>`;
}
export function graficoProgressoFases(state) {
  const radius = 26, circ = 2 * Math.PI * radius;
  const etapas = state.etapas || [];
  return `<div class="rv-gauges rv-g${etapas.length > 4 ? 3 : 2}">${etapas.map(e => {
    const pct = Number(e.prev) > 0 ? Number(e.real) / Number(e.prev) : 0;
    const off = circ * (1 - Math.max(0, Math.min(1, pct)));
    return `<div class="rv-gauge">
      <svg viewBox="0 0 64 64" role="img" aria-label="${esc(e.curto)}: ${fmtPct(pct)}%"><circle cx="32" cy="32" r="${radius}" fill="none" stroke="#e5ebf3" stroke-width="7"/>
        <circle cx="32" cy="32" r="${radius}" fill="none" stroke="#4b78b8" stroke-width="7" stroke-linecap="round" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}" transform="rotate(-90 32 32)"/></svg>
      <div><div class="rv-gauge-l">${esc(e.curto)}</div><div class="rv-gauge-v">${fmtPct(pct)}%</div><div class="rv-gauge-h">${fmtH(e.real)} de ${fmtH(e.prev)}</div></div></div>`;
  }).join('')}</div>`;
}
function blocoGraficos(state) {
  return `<div class="rv-charts rv-keep">
    <div class="rv-chart-box"><div class="rv-chart-title">Horas previstas x realizadas por fase</div>${graficoBarrasFases(state)}
      <div class="rv-legend"><span><i style="background:#d9e2ec"></i>Previsto</span><span><i style="background:#2f75b5"></i>Realizado</span></div></div>
    <div class="rv-chart-box"><div class="rv-chart-title">Progresso por fase</div>${graficoProgressoFases(state)}</div></div>`;
}

// ---------- calendário do planejamento ----------
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const DIAS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
function calendarioMes(ano, mes, porDia) {
  const primeiro = new Date(Date.UTC(ano, mes, 1)).getUTCDay();
  const dias = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  const celulas = [];
  for (let i = 0; i < primeiro; i++) celulas.push('<td class="vz"></td>');
  for (let d = 1; d <= dias; d++) {
    const iso = `${ano}-${String(mes + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const x = porDia.get(iso);
    const dow = (primeiro + d - 1) % 7;
    const fim = dow === 0 || dow === 6 ? ' fim' : '';
    celulas.push(x
      ? `<td class="dia ${x.cls}${fim}"><b>${d}</b><span>${fmtH(x.horas)}</span><em>${esc(x.etapa)}</em></td>`
      : `<td class="dia${fim}"><b>${d}</b></td>`);
  }
  while (celulas.length % 7) celulas.push('<td class="vz"></td>');
  const linhas = [];
  for (let i = 0; i < celulas.length; i += 7) linhas.push(`<tr>${celulas.slice(i, i + 7).join('')}</tr>`);
  const doMes = [...porDia.entries()].filter(([iso]) => iso.startsWith(`${ano}-${String(mes + 1).padStart(2, '0')}`)).map(([, x]) => x);
  const horas = arred2(doMes.reduce((s, x) => s + x.horas, 0));
  return `<div class="cal-mes"><div class="cal-mes-t"><span>${MESES[mes]} ${ano}</span><small>${doMes.length} visita(s) · ${fmtH(horas)}</small></div>
    <table class="cal"><thead><tr>${DIAS.map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${linhas.join('')}</tbody></table></div>`;
}
export function htmlCalendarioPlanejamento(grupos) {
  const cls = { Realizada: 'c-real', Planejada: 'c-plan', Atrasada: 'c-atr' };
  const porDia = new Map();
  grupos.forEach(g => {
    const iso = g.entrada.dataISO;
    const etapa = (g.etapaCurta || '') + (g.estimada ? '*' : '');
    if (porDia.has(iso)) { const x = porDia.get(iso); x.horas += g.horas; return; } // mesma data: soma as horas, mantém a 1ª situação
    porDia.set(iso, { cls: cls[g.situacao], horas: g.horas, etapa });
  });
  const meses = [];
  const datas = [...porDia.keys()].sort();
  let [a, m] = [Number(datas[0].slice(0, 4)), Number(datas[0].slice(5, 7)) - 1];
  const [af, mf] = [Number(datas[datas.length - 1].slice(0, 4)), Number(datas[datas.length - 1].slice(5, 7)) - 1];
  while (a < af || (a === af && m <= mf)) { meses.push(calendarioMes(a, m, porDia)); m++; if (m > 11) { m = 0; a++; } }
  return `<div class="cal-grade">${meses.join('')}</div>
    <div class="cal-legenda"><span><i class="c-real"></i>Realizada</span><span><i class="c-plan"></i>Planejada</span><span><i class="c-atr"></i>Atrasada (sem registro)</span>
    <span class="cal-dica">Em cada dia: horas previstas e etapa. Datas sem cor não têm visita planejada.</span></div>`;
}

// ---------- HTML ----------
function periodoTxt(p) {
  if (!p) return '—';
  return p[0] === p[1] ? fmtDateBR(p[0]) : `${fmtDateBR(p[0])} a ${fmtDateBR(p[1])}`;
}
function cabecalho(titulo, ctx, periodo) {
  const a = ctx.assessoria;
  const ehMover = a.programa === 'MOVER';
  const programa = PROGRAMAS[ehMover ? 'MOVER' : 'BP'];
  const logoPrograma = ehMover
    ? '<img class="rv-logo-prog" src="assets/logo-mover.jpg" alt="MOVER Hands-On">'
    : '<img class="rv-logo-prog" src="assets/logo-bp.png" alt="Brasil Mais Produtivo">';
  const empresa = a.cliente_nome || a.nome;
  const linhas = [];
  linhas.push(['Empresa', empresa]);
  if (a.cliente_nome && a.nome && a.nome !== a.cliente_nome) linhas.push(['Assessoria', a.nome]);
  linhas.push(['Programa', programa]);
  linhas.push(['Proposta', a.proposta ? 'Nº ' + a.proposta : 'Não informada']);
  if (!ehMover && a.porte) linhas.push(['Porte', a.porte]);
  if (ehMover && a.carga_contratada) linhas.push(['Carga contratada', a.carga_contratada + 'h']);
  linhas.push(['Consultor responsável', ctx.nome(ctx.ownerId)]);
  const equipe = (ctx.equipeIds || []).filter(id => id !== ctx.ownerId).map(id => ctx.nome(id));
  if (equipe.length) linhas.push(['Equipe de consultores', [ctx.nome(ctx.ownerId), ...equipe].join(', ')]);
  linhas.push(['Período', periodoTxt(periodo)]);
  return `
  <div class="rv-head">
    <img class="rv-logo-senai" src="assets/logo-senai.png" alt="SENAI">
    <div class="rv-title"><h1>${esc(titulo)}</h1><div class="rv-sub">${esc(empresa)}</div></div>
    ${logoPrograma}
  </div>
  <dl class="rv-info">${linhas.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
}

function kpis(itens) {
  return `<div class="rv-kpis">${itens.map(([l, v, s]) => `<div class="rv-kpi"><small>${esc(l)}</small><strong>${esc(v)}</strong>${s ? `<span>${esc(s)}</span>` : ''}</div>`).join('')}</div>`;
}

export function estiloPagina(titulo, ctx) {
  const rodape = `${titulo} · ${ctx.assessoria.cliente_nome || ctx.assessoria.nome}`;
  const q = s => JSON.stringify(String(s)).replace(/</g, '\\3c ');
  return `@page{size:A4 landscape;margin:12mm 10mm 15mm 10mm;` +
    `@bottom-left{content:${q('Emitido em ' + fmtDateBR(ctx.hojeISO))};font:8pt Arial,sans-serif;color:#5b6b7d}` +
    `@bottom-center{content:${q(rodape)};font:8pt Arial,sans-serif;color:#5b6b7d}` +
    `@bottom-right{content:"Página " counter(page) " de " counter(pages);font:8pt Arial,sans-serif;color:#5b6b7d}}`;
}

function resumoFases(state) {
  const linhas = (state.etapas || []).map(e => {
    const it = Array.isArray(e.entregaveis) ? e.entregaveis : [];
    const feitos = it.filter(d => d.done).length;
    return `<tr><td class="l">${esc(e.nome)}</td><td>${fmtH(e.prev)}</td><td>${fmtH(e.real)}</td><td>${fmtH(Number(e.prev) - Number(e.real))}</td><td>${feitos} de ${it.length}</td></tr>`;
  }).join('');
  return `<section class="rv-sec rv-keep"><h2>Resumo das fases</h2>
    <table class="rv-t rv-t-mini"><thead><tr><th class="l">Fase / etapa</th><th>Previsto</th><th>Realizado</th><th>Saldo</th><th>Entregáveis concluídos</th></tr></thead><tbody>${linhas}</tbody></table></section>`;
}
function listaEntregaveis(state) {
  return `<section class="rv-sec"><h2>Entregáveis por fase</h2><div class="rv-entregaveis">${(state.etapas || []).map(e => `
    <div class="rv-ent-card"><h3>${esc(e.nome)}</h3><ul>${(e.entregaveis || []).map(d => {
      const label = `${d.item ? d.item + ' — ' : ''}${d.label || 'Entregável sem nome'}`;
      return `<li class="${d.done ? 'ok' : ''}">${d.done ? 'Concluído' : 'Pendente'} · ${d.required ? 'Obrigatório' : 'Opcional'} · ${esc(label)}</li>`;
    }).join('')}</ul></div>`).join('')}</div></section>`;
}

export function htmlRelatorioRealizadas(state, ctx) {
  const r = calcularRealizadas(state, ctx);
  const t = r.totais;
  const totalReal = (state.etapas || []).reduce((s, e) => s + Number(e.real || 0), 0);
  const pct = state.totalPrevisto > 0 ? (totalReal / state.totalPrevisto * 100).toFixed(1).replace('.', ',') + '%' : '—';
  let corpo;
  if (!r.grupos.length) {
    corpo = '<p class="rv-vazio">Nenhuma visita realizada registrada até o momento.</p>';
  } else {
    const tabelas = r.grupos.map(g => g.parts.map((p, i) => `<tr>
        <td class="c">${fmtDateBR(g.visita.dataISO)}</td>
        <td class="l">${esc(g.etapa)}</td>
        <td class="l">${esc(p.nome)}</td>
        <td class="l ativ">${i === 0
          ? ((g.visita.resumo || []).length ? (g.visita.resumo || []).map(x => `<p>${esc(x)}</p>`).join('') : '—')
          : '<em>Mesma visita (descrição na primeira linha).</em>'}</td>
        <td class="n">${fmtH(p.horas)}</td>
        <td class="n">${g.desloc > 0 ? fmtH(g.desloc) : '—'}</td></tr>`).join('')).map(rows => `<tbody>${rows}</tbody>`).join('');
    corpo = `<table class="rv-t rv-main"><colgroup><col style="width:8%"><col style="width:16%"><col style="width:15%"><col><col style="width:7%"><col style="width:11.5%"></colgroup>
      <thead><tr><th>Data</th><th class="l">Etapa</th><th class="l">Consultor</th><th class="l">Atividade realizada</th><th>Horas</th><th>Deslocamento</th></tr></thead>${tabelas}</table>`;
  }
  const equipe = t.porConsultor.length > 1 || (ctx.equipeIds || []).length > 1;
  const totais = r.grupos.length ? `
    <section class="rv-sec rv-keep"><h2>Totais</h2>
      <div class="rv-tot-wrap">
      <table class="rv-t rv-t-mini rv-tot"><tbody>
        <tr><th class="l">Visitas realizadas</th><td>${t.visitas}</td></tr>
        <tr><th class="l">Total de horas realizadas${equipe ? ' (equipe)' : ''}</th><td>${fmtH(t.horas)}</td></tr>
        <tr><th class="l">Total de deslocamento realizado</th><td>${fmtH(t.desloc)}</td></tr></tbody></table>
      ${equipe ? `<table class="rv-t rv-t-mini rv-cons"><thead><tr><th class="l">Horas por consultor</th><th>Visitas</th><th>Horas</th><th>Deslocamento</th></tr></thead><tbody>${
        t.porConsultor.map(c => `<tr><td class="l">${esc(c.nome)}</td><td>${c.visitas}</td><td>${fmtH(c.horas)}</td><td>${fmtH(c.desloc)}</td></tr>`).join('')}
        <tr class="tf"><td class="l">Total da equipe (assessoria)</td><td>${t.visitas}</td><td>${fmtH(t.horas)}</td><td>${fmtH(t.desloc)}</td></tr></tbody></table>` : ''}
      </div>
      <p class="rv-nota">O deslocamento é registrado por visita, fora da carga horária; cada consultor participante recebe o valor integral e o total da assessoria conta cada visita uma única vez. O total da equipe não é a soma das linhas por consultor nas colunas Visitas e Deslocamento.${
        r.divergencias ? ' <strong>Atenção: ' + r.divergencias + ' visita(s) com horas dos participantes diferentes do total da visita.</strong>' : ''}</p>
    </section>` : '';
  return `<div class="rv" data-rel="realizadas">${cabecalho('RELATÓRIO DE VISITAS REALIZADAS', ctx, r.periodo)}
    ${kpis([
      ['Visitas realizadas', String(t.visitas)],
      ['Horas realizadas', fmtH(totalReal), `de ${fmtH(state.totalPrevisto)} previstas`],
      ['Progresso da carga', pct],
      ['Deslocamento', fmtH(t.desloc), 'fora da carga horária']
    ])}
    ${blocoGraficos(state)}
    ${corpo}${totais}${resumoFases(state)}${ctx.incluirEntregaveis ? listaEntregaveis(state) : ''}</div>`;
}

export function htmlRelatorioPlanejamento(state, ctx) {
  const r = calcularPlanejamento(state, ctx);
  const t = r.totais;
  const S = t.porSituacao;
  let corpo;
  if (!r.grupos.length) {
    corpo = '<p class="rv-vazio">Nenhuma visita planejada registrada até o momento.</p>';
  } else {
    corpo = htmlCalendarioPlanejamento(r.grupos) +
      (r.grupos.some(g => g.estimada) ? '<p class="rv-nota">* Etapa não informada no planejamento: indicada pela projeção do cronograma do sistema (as horas planejadas preenchem as fases em ordem).</p>' : '');
  }
  const equipe = t.porConsultor.length > 1 || (ctx.equipeIds || []).length > 1;
  const totais = r.grupos.length ? `
    <section class="rv-sec rv-keep"><h2>Totais</h2>
      <div class="rv-tot-wrap">
      <table class="rv-t rv-t-mini rv-sits"><thead><tr><th class="l">Situação</th><th>Visitas</th><th>Horas previstas</th><th>Deslocamento previsto</th></tr></thead><tbody>
        <tr><td class="l">Já realizadas (planejamento executado)</td><td>${S.Realizada.visitas}</td><td>${fmtH(S.Realizada.horas)}</td><td>${fmtH(S.Realizada.desloc)}</td></tr>
        <tr><td class="l">Planejadas (ainda pendentes)</td><td>${S.Planejada.visitas}</td><td>${fmtH(S.Planejada.horas)}</td><td>${fmtH(S.Planejada.desloc)}</td></tr>
        <tr><td class="l">Atrasadas (data passada, sem registro)</td><td>${S.Atrasada.visitas}</td><td>${fmtH(S.Atrasada.horas)}</td><td>${fmtH(S.Atrasada.desloc)}</td></tr>
        <tr class="tf"><td class="l">Total do planejamento</td><td>${t.visitas}</td><td>${fmtH(t.horas)}</td><td>${fmtH(t.desloc)}</td></tr></tbody></table>
      ${equipe ? `<table class="rv-t rv-t-mini rv-cons"><thead><tr><th class="l">Horas planejadas por consultor</th><th>Realizadas</th><th>Planejadas</th><th>Atrasadas</th><th>Total</th></tr></thead><tbody>${
        t.porConsultor.map(c => `<tr><td class="l">${esc(c.nome)}</td><td>${fmtH(c.Realizada)}</td><td>${fmtH(c.Planejada)}</td><td>${fmtH(c.Atrasada)}</td><td>${fmtH(c.total)}</td></tr>`).join('')}
        <tr class="tf"><td class="l">Total da equipe</td><td>${fmtH(S.Realizada.horas)}</td><td>${fmtH(S.Planejada.horas)}</td><td>${fmtH(S.Atrasada.horas)}</td><td>${fmtH(t.horas)}</td></tr></tbody></table>` : ''}
      </div>
      <p class="rv-nota">Uma visita planejada é indicada como <strong>Realizada</strong> quando existe visita registrada na mesma data (o sistema relaciona planejamento e realização apenas pela data). As horas dessas linhas pertencem ao planejamento histórico e já estão no relatório de visitas realizadas — não são horas a executar. O total de deslocamento conta cada visita uma única vez.</p>
    </section>` : '';
  const totalReal = (state.etapas || []).reduce((s, e) => s + Number(e.real || 0), 0);
  return `<div class="rv" data-rel="planejamento">${cabecalho('PLANEJAMENTO DE VISITAS', ctx, r.periodo)}
    ${kpis([
      ['Visitas planejadas', String(t.visitas), `${S.Planejada.visitas} pendente(s) · ${S.Atrasada.visitas} atrasada(s)`],
      ['Horas previstas (total)', fmtH(t.horas), `${fmtH(S.Planejada.horas)} ainda pendentes`],
      ['Deslocamento previsto', fmtH(t.desloc)],
      ['Carga: realizado + pendente', `${fmtH(totalReal + S.Planejada.horas)}`, `de ${fmtH(state.totalPrevisto)} previstas`]
    ])}
    ${blocoGraficos(state)}
    ${corpo}${totais}${resumoFases(state)}</div>`;
}
