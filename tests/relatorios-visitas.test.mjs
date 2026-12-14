// Relatórios de visitas realizadas e de planejamento (js/relatorios-visitas.js).
// Rodar: node --test tests/relatorios-visitas.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, defaultStateMover } from '../js/stage-template.js';
import { calcularRealizadas, calcularPlanejamento, htmlRelatorioRealizadas, htmlRelatorioPlanejamento, estiloPagina, fmtH } from '../js/relatorios-visitas.js';

const A = 'ana', B = 'beto';
const nomes = { ana: 'Ana Souza', beto: 'Beto Lima' };
const ctx = (extra = {}) => ({
  assessoria: { nome: 'Metalúrgica Alfa', cliente_nome: 'Alfa Indústria Ltda', proposta: '123/2027', programa: 'BP', porte: 'EPP' },
  ownerId: A, equipeIds: [A], nome: id => nomes[id] || 'Consultor', hojeISO: '2027-02-10', ...extra
});
const visita = (id, dataISO, horas, extra = {}) => ({ id, dataISO, horasNoDia: horas, primaryEtapaId: 'T1', etapaSnapshots: { T1: { horas, status: 'Em andamento' } }, resumo: ['Reunião de diagnóstico.'], ...extra });
const plano = (id, dataISO, horas, extra = {}) => ({ id, dataISO, horas, ...extra });

test('B+P com visitas realizadas: totais, ordem e descrição sem invenção', () => {
  const s = defaultState('EPP');
  s.visitas = [visita('v2', '2027-02-02', 4, { deslocamentoHoras: 1 }), visita('v1', '2027-02-01', 8, { resumo: [] })];
  const r = calcularRealizadas(s, ctx());
  assert.deepEqual(r.grupos.map(g => g.visita.id), ['v1', 'v2']);
  assert.equal(r.totais.visitas, 2);
  assert.equal(r.totais.horas, 12);
  assert.equal(r.totais.desloc, 1);
  assert.deepEqual(r.totais.porConsultor.map(c => [c.nome, c.horas]), [['Ana Souza', 12]]);
  const h = htmlRelatorioRealizadas(s, ctx());
  assert.match(h, /RELATÓRIO DE VISITAS REALIZADAS/);
  assert.match(h, /Reunião de diagnóstico/);
  assert.match(h, /Brasil Mais Produtivo/);
  assert.ok(h.indexOf('01/02/2027') < h.indexOf('02/02/2027'));
});

test('vários consultores: uma linha por participação; 4h + 4h = 8h da equipe; deslocamento uma vez por visita', () => {
  const s = defaultState('EPP');
  s.visitas = [visita('v1', '2027-01-05', 8, { deslocamentoHoras: 1.5, participantes: [{ consultorId: A, nome: 'Ana S.', horas: 4 }, { consultorId: B, nome: 'Beto L.', horas: 4 }] })];
  const c = ctx({ equipeIds: [A, B] });
  const r = calcularRealizadas(s, c);
  assert.equal(r.grupos[0].parts.length, 2);
  assert.equal(r.totais.horas, 8);
  assert.equal(r.totais.desloc, 1.5);
  assert.deepEqual(r.totais.porConsultor.map(x => [x.id, x.horas, x.desloc]), [[A, 4, 1.5], [B, 4, 1.5]]);
  assert.equal(r.divergencias, 0);
  const h = htmlRelatorioRealizadas(s, c);
  assert.equal((h.match(/Ana S\./g) || []).length >= 1, true);
  assert.match(h, /Total da equipe/);
  assert.match(h, /Equipe de consultores/);
});

test('duas visitas na mesma data permanecem como registros distintos', () => {
  const s = defaultState('EPP');
  s.visitas = [visita('a', '2027-03-01', 4), visita('b', '2027-03-01', 3)];
  const r = calcularRealizadas(s, ctx());
  assert.equal(r.grupos.length, 2);
  assert.equal(r.totais.horas, 7);
  assert.equal((htmlRelatorioRealizadas(s, ctx()).match(/<td class="c">01\/03\/2027/g) || []).length, 2);
});

test('divergência entre participantes e total da visita é sinalizada', () => {
  const s = defaultState('EPP');
  s.visitas = [visita('v1', '2027-01-05', 8, { participantes: [{ consultorId: A, nome: 'Ana', horas: 4 }] })];
  assert.equal(calcularRealizadas(s, ctx()).divergencias, 1);
});

test('sem visitas realizadas / sem planejamento: mensagem clara e cabeçalho mantido', () => {
  const s = defaultState('EPP');
  const hr = htmlRelatorioRealizadas(s, ctx());
  const hp = htmlRelatorioPlanejamento(s, ctx());
  assert.match(hr, /Nenhuma visita realizada registrada até o momento\./);
  assert.match(hp, /Nenhuma visita planejada registrada até o momento\./);
  assert.match(hr, /Alfa Indústria Ltda/); assert.match(hp, /Proposta/);
  assert.doesNotMatch(hr, /rv-main/); assert.doesNotMatch(hp, /rv-main/);
});

test('planejamento: situação derivada (Realizada / Atrasada / Planejada), sem novo status', () => {
  const s = defaultState('EPP');
  s.visitas = [visita('v1', '2027-02-01', 8)];
  s.visitasPlanejadas = [plano('p1', '2027-02-01', 8, { etapaId: 'T1' }), plano('p2', '2027-02-05', 8, { etapaId: 'T1', deslocamentoHoras: 1 }), plano('p3', '2027-02-20', 8, { etapaId: 'T2', deslocamentoHoras: 2 })];
  const r = calcularPlanejamento(s, ctx());
  assert.deepEqual(r.grupos.map(g => g.situacao), ['Realizada', 'Atrasada', 'Planejada']);
  const S = r.totais.porSituacao;
  assert.deepEqual([S.Realizada.horas, S.Atrasada.horas, S.Planejada.horas], [8, 8, 8]);
  assert.equal(r.totais.horas, 24); assert.equal(r.totais.desloc, 3); assert.equal(r.totais.visitas, 3);
});

test('planejamento sem etapa: usa a projeção do cronograma (marcada como estimada) ou traço', () => {
  const s = defaultState('EPP');
  s.visitasPlanejadas = [plano('p1', '2027-02-20', 8)];
  const g = calcularPlanejamento(s, ctx()).grupos[0];
  assert.equal(g.estimada, true);
  assert.match(g.etapa, /Fase 01/);
  assert.match(htmlRelatorioPlanejamento(s, ctx()), /Etapa não informada no planejamento/);
});

test('planejamento com equipe: horas por consultor e total da equipe', () => {
  const s = defaultState('EPP');
  s.visitasPlanejadas = [plano('p1', '2027-02-20', 8, { etapaId: 'T1', participantes: [{ consultorId: A, nome: 'Ana', horas: 4 }, { consultorId: B, nome: 'Beto', horas: 4 }] }),
    plano('p2', '2027-02-21', 6, { etapaId: 'T1', participantes: [{ consultorId: A, nome: 'Ana', horas: 6 }] })];
  const r = calcularPlanejamento(s, ctx({ equipeIds: [A, B] }));
  assert.equal(r.grupos[0].parts.length, 2);
  assert.equal(r.totais.horas, 14);
  const porId = Object.fromEntries(r.totais.porConsultor.map(c => [c.id, c.total]));
  assert.deepEqual(porId, { [A]: 10, [B]: 4 });
});

test('MOVER: etapas T1–T9 do próprio programa, sem prazos nem etapas do B+P', () => {
  const s = defaultStateMover(200);
  s.visitas = [visita('v1', '2027-02-01', 8, { primaryEtapaId: 'T3', etapaSnapshots: { T3: { horas: 8, status: 'Em andamento' } } })];
  s.visitasPlanejadas = [plano('p1', '2027-02-15', 8, { etapaId: 'T4' })];
  const c = ctx({ assessoria: { nome: 'Beta', cliente_nome: 'Beta SA', programa: 'MOVER', carga_contratada: 200 } });
  const hr = htmlRelatorioRealizadas(s, c), hp = htmlRelatorioPlanejamento(s, c);
  for (const h of [hr, hp]) { assert.match(h, /MOVER — HandsOn/); assert.match(h, /logo-mover/); assert.doesNotMatch(h, /logo-bp|Porte|Fase 01/); }
  assert.match(hr, /Carga contratada/);
  assert.match(hr, /T3/);
});

test('realizada + planejada na mesma data não soma duas vezes nos totais de cada relatório', () => {
  const s = defaultState('EPP');
  s.visitas = [visita('v1', '2027-02-01', 8)];
  s.etapas[0].real = 8; // o app mantém etapas[].real a partir das visitas (recomputeEtapas)
  s.visitasPlanejadas = [plano('p1', '2027-02-01', 8, { etapaId: 'T1' })];
  assert.equal(calcularRealizadas(s, ctx()).totais.horas, 8);
  const p = calcularPlanejamento(s, ctx());
  assert.equal(p.totais.porSituacao.Planejada.horas, 0);
  assert.equal(p.totais.porSituacao.Realizada.horas, 8);
  assert.match(htmlRelatorioPlanejamento(s, ctx()), /Carga: realizado \+ pendente[\s\S]*?<strong>8h<\/strong>/);
});

test('nomes longos e caracteres especiais são escapados', () => {
  const s = defaultState('EPP');
  s.visitas = [visita('v1', '2027-02-01', 2, { resumo: ['<script>x</script> & "aspas"'] })];
  const h = htmlRelatorioRealizadas(s, ctx({ assessoria: { nome: 'X'.repeat(120) + ' <b>', programa: 'BP' } }));
  assert.doesNotMatch(h, /<script>x/);
  assert.match(h, /&lt;script&gt;/);
  assert.match(h, /&lt;b&gt;/);
});

test('entregáveis só aparecem quando a opção está marcada; estiloPagina define A4 paisagem e paginação', () => {
  const s = defaultState('EPP');
  assert.doesNotMatch(htmlRelatorioRealizadas(s, ctx()), /Entregáveis por fase/);
  assert.match(htmlRelatorioRealizadas(s, ctx({ incluirEntregaveis: true })), /Entregáveis por fase/);
  const css = estiloPagina('Planejamento de visitas', ctx());
  assert.match(css, /size:A4 landscape/); assert.match(css, /counter\(page\)/); assert.match(css, /Emitido em 10\/02\/2027/);
});

test('leitura apenas: o state não é alterado', () => {
  const s = defaultState('EPP');
  s.visitas = [visita('v1', '2027-02-01', 8)]; s.visitasPlanejadas = [plano('p1', '2027-02-05', 8)];
  const antes = JSON.stringify(s);
  htmlRelatorioRealizadas(s, ctx()); htmlRelatorioPlanejamento(s, ctx());
  assert.equal(JSON.stringify(s), antes);
  assert.equal(fmtH(1.5), '1,5h');
});

test('planejamento em calendário: dias pintados por situação, um mês por bloco, sem tabela de linhas', () => {
  const s = defaultState('EPP');
  s.visitas = [visita('v1', '2027-02-01', 8)];
  s.visitasPlanejadas = [plano('p1', '2027-02-01', 8, { etapaId: 'T1' }), plano('p2', '2027-02-05', 8, { etapaId: 'T1' }), plano('p3', '2027-04-20', 6, { etapaId: 'T2' })];
  const h = htmlRelatorioPlanejamento(s, ctx());
  assert.equal((h.match(/class="cal-mes"/g) || []).length, 3); // fev, mar (vazio), abr
  assert.equal((h.match(/class="dia c-real/g) || []).length, 1);
  assert.equal((h.match(/class="dia c-atr/g) || []).length, 1);
  assert.equal((h.match(/class="dia c-plan/g) || []).length, 1);
  assert.doesNotMatch(h, /rv-main/);
  assert.match(h, /Fevereiro 2027/); assert.match(h, /Abril 2027/);
});

test('relatório de realizadas volta a trazer os gráficos de barras e de progresso por fase', () => {
  const h = htmlRelatorioRealizadas(defaultState('EPP'), ctx());
  assert.match(h, /Horas previstas x realizadas por fase/); assert.match(h, /Progresso por fase/);
  assert.equal((h.match(/class="rv-gauge"/g) || []).length, 4);
  const m = htmlRelatorioRealizadas(defaultStateMover(200), ctx());
  assert.equal((m.match(/class="rv-gauge"/g) || []).length, 9);
});

test('planejamento também traz os gráficos e o resumo das fases', () => {
  const h = htmlRelatorioPlanejamento(defaultState('EPP'), ctx());
  assert.match(h, /Horas previstas x realizadas por fase/); assert.match(h, /Progresso por fase/); assert.match(h, /Resumo das fases/);
});
