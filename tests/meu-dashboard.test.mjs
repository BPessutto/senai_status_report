// node --test tests/meu-dashboard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPACIDADE_MENSAL, META_MENSAL_HORAS, montarAtendimentos, resumoMes, resumoAno, porSemana, semanasDoMes,
  porModalidade, bancoMensal, bancoAcumulado, diasAcimaDoLimite, resumoPorAtendimento,
  resumoTextoMensal, resumoTextoAnual, statusDoMes,
} from '../js/meu-dashboard.js';

const EU = 'u-eu', OUTRO = 'u-outro', HOJE = '2027-01-15';
const ass = (o) => ({ id: 'a1', owner_id: EU, programa: 'BP', nome: 'B+P Alfa', cliente_nome: 'Alfa', ativo: true, data: {}, ...o });
const mk = (o = {}) => montarAtendimentos({ userId: EU, hoje: HOJE, ...o });
const soma = (l, e) => l.filter(a => a.estado === e).reduce((s, a) => s + a.horas, 0);

test('constantes: 144h = 100%, meta 80% = 115,2h', () => {
  assert.equal(CAPACIDADE_MENSAL, 144);
  assert.equal(META_MENSAL_HORAS, 115.2);
});

test('ocupação realizada e comprometida (fórmulas)', () => {
  const a = ass({ data: { visitas: [{ dataISO: '2027-01-05', horasNoDia: 72 }], visitasPlanejadas: [{ dataISO: '2027-01-20', horas: 36 }] } });
  const r = resumoMes(mk({ assessorias: [a] }), 2027, 1, HOJE);
  assert.equal(r.realizado, 72); assert.equal(r.ocupRealizada, 50);
  assert.equal(r.planejado, 36); assert.equal(r.comprometido, 108); assert.equal(r.ocupComprometida, 75);
  assert.equal(r.meta, 115.2); assert.equal(r.restanteMeta, 43.2); assert.equal(r.atingiuMeta, false);
});

test('meta de 80% atingida exatamente em 115,2h', () => {
  const a = ass({ data: { visitas: [{ dataISO: '2027-01-05', horasNoDia: 115.2 }] } });
  const r = resumoMes(mk({ assessorias: [a] }), 2027, 1, HOJE);
  assert.equal(r.atingiuMeta, true); assert.equal(r.restanteMeta, 0); assert.equal(r.ocupRealizada, 80);
});

test('ocupação NÃO é limitada a 100% (horas > 144)', () => {
  const a = ass({ data: { visitas: [{ dataISO: '2027-01-05', horasNoDia: 100 }, { dataISO: '2027-01-06', horasNoDia: 72 }] } });
  const r = resumoMes(mk({ assessorias: [a] }), 2027, 1, HOJE);
  assert.equal(r.realizado, 172); assert.equal(r.ocupRealizada, 119.44); assert.ok(r.ocupRealizada > 100);
});

test('deslocamento fica separado e NUNCA entra na ocupação', () => {
  const a = ass({ data: { visitas: [{ dataISO: '2027-01-05', horasNoDia: 8, deslocamentoHoras: 2 }], visitasPlanejadas: [{ dataISO: '2027-01-25', horas: 8, deslocamentoHoras: 1.5 }] } });
  const r = resumoMes(mk({ assessorias: [a] }), 2027, 1, HOJE);
  assert.equal(r.realizado, 8); assert.equal(r.planejado, 8);
  assert.equal(r.deslocRealizado, 2); assert.equal(r.deslocPlanejado, 1.5);
  assert.equal(r.ocupRealizada, arred2(8 / 144 * 100));
  assert.equal(r.deslocamentosRealizados, 1); assert.equal(r.deslocamentosPlanejados, 1);
});
const arred2 = (n) => Math.round(n * 100) / 100;

test('planejado x realizado: visita registrada prevalece e a planejada da mesma data não conta em dobro', () => {
  const a = ass({ data: {
    visitas: [{ dataISO: '2027-01-05', horasNoDia: 6 }],
    visitasPlanejadas: [{ dataISO: '2027-01-05', horas: 8 }, { dataISO: '2027-01-20', horas: 8 }],
  } });
  const l = mk({ assessorias: [a] });
  assert.equal(l.length, 2);
  assert.equal(soma(l, 'realizado'), 6); assert.equal(soma(l, 'planejado'), 8);
  assert.equal(l.find(x => x.estado === 'realizado').horasPlanejadas, 8, 'planejado original fica só como informação');
});

test('planejado com data passada e sem registro vira "atrasado" e não entra no comprometido', () => {
  const a = ass({ data: { visitasPlanejadas: [{ dataISO: '2027-01-10', horas: 8 }, { dataISO: '2027-01-15', horas: 4 }] } });
  const r = resumoMes(mk({ assessorias: [a] }), 2027, 1, HOJE);
  assert.equal(r.atrasado, 8); assert.equal(r.planejado, 4); // hoje (15) ainda conta como futuro
  assert.equal(r.comprometido, 4);
});

test('dois atendimentos no MESMO dia somam (treinamento 4h + B+P 4h = 8h) e mantêm modalidade', () => {
  const a = ass({ data: { visitas: [{ dataISO: '2027-01-05', horasNoDia: 4 }] } });
  const aulas = [{ id: 'x', treinamento_id: 't1', data_iso: '2027-01-05', instrutor_id: EU, horas_planejadas: 4, realizada: true, horas_realizadas: 4, deslocamento_realizado: 0 }];
  const t = [{ id: 't1', nome: 'Lean', empresa_nome: 'Prolink', status: 'em_andamento' }];
  const l = mk({ assessorias: [a], aulas, treinamentos: t });
  const r = resumoMes(l, 2027, 1, HOJE);
  assert.equal(r.realizado, 8); assert.equal(l.length, 2);
  assert.deepEqual(l.map(x => x.modalidade).sort(), ['BP', 'TREINAMENTO']);
  assert.equal(r.nRealizados, 2);
});

test('duas visitas na mesma assessoria e data também somam', () => {
  const a = ass({ data: { visitas: [{ dataISO: '2027-01-05', horasNoDia: 3 }, { dataISO: '2027-01-05', horasNoDia: 2 }] } });
  assert.equal(resumoMes(mk({ assessorias: [a] }), 2027, 1, HOJE).realizado, 5);
});

test('treinamento com 2 instrutores: só a MINHA linha (carga pedagógica não entra)', () => {
  const aulas = [
    { id: '1', treinamento_id: 't1', data_iso: '2027-01-05', instrutor_id: EU, horas_planejadas: 8, realizada: true, horas_realizadas: 8, deslocamento_realizado: 1 },
    { id: '2', treinamento_id: 't1', data_iso: '2027-01-05', instrutor_id: OUTRO, horas_planejadas: 8, realizada: true, horas_realizadas: 8, deslocamento_realizado: 2 },
  ];
  const t = [{ id: 't1', nome: 'Lean', empresa_nome: 'Prolink', status: 'em_andamento', carga_horaria: 16 }];
  const r = resumoMes(mk({ aulas, treinamentos: t }), 2027, 1, HOJE);
  assert.equal(r.realizado, 8); assert.equal(r.deslocRealizado, 1);
});

test('treinamento: aula realizada usa horas_realizadas (não a planejada); cancelado não gera compromisso', () => {
  const aulas = [
    { id: '1', treinamento_id: 't1', data_iso: '2027-01-05', instrutor_id: EU, horas_planejadas: 8, realizada: true, horas_realizadas: 6 },
    { id: '2', treinamento_id: 't1', data_iso: '2027-01-25', instrutor_id: EU, horas_planejadas: 8, realizada: false },
    { id: '3', treinamento_id: 't2', data_iso: '2027-01-26', instrutor_id: EU, horas_planejadas: 8, realizada: false },
    { id: '4', treinamento_id: 't3', data_iso: '2027-01-27', instrutor_id: EU, horas_planejadas: 8, realizada: false },
  ];
  const t = [{ id: 't1', status: 'em_andamento' }, { id: 't2', status: 'cancelado' }, { id: 't3', status: 'concluido' }];
  const r = resumoMes(mk({ aulas, treinamentos: t }), 2027, 1, HOJE);
  assert.equal(r.realizado, 6); assert.equal(r.planejado, 8);
});

test('assessoria: só a minha fatia de participantes; vinculado sem participantes não conta; arquivada não tem planejado', () => {
  const comPart = ass({ id: 'a2', owner_id: OUTRO, data: { visitas: [{ dataISO: '2027-01-05', horasNoDia: 12, participantes: [{ consultorId: OUTRO, horas: 8 }, { consultorId: EU, horas: 4 }], deslocamentoHoras: 1 }] } });
  const semPart = ass({ id: 'a3', owner_id: OUTRO, data: { visitas: [{ dataISO: '2027-01-06', horasNoDia: 8 }] } });
  const arq = ass({ id: 'a4', ativo: false, data: { visitas: [{ dataISO: '2027-01-07', horasNoDia: 5 }], visitasPlanejadas: [{ dataISO: '2027-01-28', horas: 9 }] } });
  const r = resumoMes(mk({ assessorias: [comPart, semPart, arq] }), 2027, 1, HOJE);
  assert.equal(r.realizado, 9); // 4 (minha fatia) + 5 (arquivada, histórico preservado)
  assert.equal(r.planejado, 0);
  assert.equal(r.deslocRealizado, 1); // participante recebe o valor integral
});

test('diagnóstico: consolidado = realizado, ativo = planejado; prospecção ignorada', () => {
  const dg = [
    { id: 'd1', tipo: 'diagnostico', status: 'consolidado', data_inicio: '2027-01-05', horas: 4, empresa_nome: 'X', programa: 'BP' },
    { id: 'd2', tipo: 'diagnostico', status: 'ativo', data_inicio: '2027-01-20', horas: 6, empresa_nome: 'Y' },
    { id: 'd3', tipo: 'prospeccao', status: 'ativo', data_inicio: '2027-01-21', horas: 9, empresa_nome: 'Z' },
  ];
  const r = resumoMes(mk({ diagnosticos: dg }), 2027, 1, HOJE);
  assert.equal(r.realizado, 4); assert.equal(r.planejado, 6);
});

test('mudança de mês: horas de 31/01 e 01/02 ficam cada uma no seu mês', () => {
  const a = ass({ data: { visitas: [{ dataISO: '2027-01-31', horasNoDia: 8 }, { dataISO: '2027-02-01', horasNoDia: 4 }] } });
  const l = mk({ assessorias: [a] });
  assert.equal(resumoMes(l, 2027, 1, HOJE).realizado, 8);
  assert.equal(resumoMes(l, 2027, 2, HOJE).realizado, 4);
});

test('mudança de ano: dezembro/janeiro e totais anuais', () => {
  const a = ass({ data: { visitas: [{ dataISO: '2026-12-31', horasNoDia: 8 }, { dataISO: '2027-01-01', horasNoDia: 4 }] } });
  const l = mk({ assessorias: [a] });
  assert.equal(resumoAno(l, 2026, HOJE).total.realizado, 8);
  assert.equal(resumoAno(l, 2027, HOJE).total.realizado, 4);
  assert.equal(resumoAno(l, 2027, HOJE).total.capacidade, 1728);
});

test('sem dados: tudo zero, sem NaN, texto coerente', () => {
  const l = mk({});
  const r = resumoMes(l, 2027, 1, HOJE);
  assert.equal(r.realizado, 0); assert.equal(r.ocupRealizada, 0); assert.equal(r.restanteMeta, 115.2);
  const a = resumoAno(l, 2027, HOJE);
  assert.ok(a.meses.every(m => m.realizado === 0));
  assert.equal(a.mesesNaMeta, 0);
  const txt = resumoTextoMensal({ rotuloMes: 'janeiro/2027', r, modalidades: porModalidade(l, '2027-01-01', '2027-01-31'), banco: bancoMensal(l, [], 2027, HOJE).meses[0] });
  assert.match(txt[0], /não há atendimento/); assert.ok(!txt.join(' ').includes('NaN'));
  assert.match(resumoTextoAnual({ ano: 2027, a, modalidades: [], banco: bancoMensal(l, [], 2027, HOJE) })[0], /não há atendimento/);
});

test('mês sem registros no meio do ano continua com valores zerados', () => {
  const a = ass({ data: { visitas: [{ dataISO: '2027-03-05', horasNoDia: 10 }] } });
  const an = resumoAno(mk({ assessorias: [a] }), 2027, HOJE);
  assert.equal(an.meses[1].realizado, 0); assert.equal(an.meses[2].realizado, 10);
});

test('semanas: segunda a domingo recortadas pelo mês; soma das semanas = mês', () => {
  const sem = semanasDoMes(2027, 1); // 01/01/2027 é sexta
  assert.deepEqual(sem[0], { n: 1, inicio: '2027-01-01', fim: '2027-01-03' });
  assert.equal(sem[sem.length - 1].fim, '2027-01-31');
  const a = ass({ data: { visitas: [
    { dataISO: '2026-12-31', horasNoDia: 99 }, { dataISO: '2027-01-01', horasNoDia: 2 }, { dataISO: '2027-01-04', horasNoDia: 8 },
    { dataISO: '2027-01-31', horasNoDia: 3 }, { dataISO: '2027-02-01', horasNoDia: 99 }],
    visitasPlanejadas: [{ dataISO: '2027-01-20', horas: 5 }] } });
  const l = mk({ assessorias: [a] });
  const ps = porSemana(l, 2027, 1);
  assert.equal(ps[0].realizado, 2); assert.equal(ps[1].realizado, 8); assert.equal(ps[ps.length - 1].realizado, 3);
  assert.equal(ps.reduce((s, w) => s + w.realizado, 0), resumoMes(l, 2027, 1, HOJE).realizado);
  assert.equal(ps.reduce((s, w) => s + w.planejado, 0), 5);
  const todos = semanasDoMes(2028, 2); assert.equal(todos[todos.length - 1].fim, '2028-02-29'); // bissexto
});

test('anual: meses encerrados x atual x futuro e contagem de metas', () => {
  const v = (m, h) => ({ dataISO: `2027-${m}-05`, horasNoDia: h });
  const a = ass({ data: { visitas: [v('01', 120)], visitasPlanejadas: [{ dataISO: '2027-02-10', horas: 100 }] } });
  const an = resumoAno(mk({ assessorias: [a] }), 2027, '2027-03-10');
  assert.equal(an.meses[0].status, 'encerrado'); assert.equal(an.meses[2].status, 'atual'); assert.equal(an.meses[3].status, 'futuro');
  assert.equal(an.mesesEncerrados, 2); assert.equal(an.mesesNaMeta, 1);
  assert.equal(an.ocupMesesEncerrados, arred2(120 / 288 * 100));
  assert.equal(an.total.meta, 1382.4);
  assert.equal(statusDoMes(2026, 12, '2027-01-01'), 'encerrado');
  // ano futuro: nada encerrado -> sem taxa de desempenho
  assert.equal(resumoAno([], 2030, '2027-01-01').ocupMesesEncerrados, null);
});

test('modalidade: horas, % e quantidade; ignora planejado no percentual', () => {
  const a = ass({ data: { visitas: [{ dataISO: '2027-01-05', horasNoDia: 6 }], visitasPlanejadas: [{ dataISO: '2027-01-20', horas: 50 }] } });
  const m = ass({ id: 'a2', programa: 'MOVER', nome: 'M', data: { visitas: [{ dataISO: '2027-01-06', horasNoDia: 2 }] } });
  const dg = [{ id: 'd', tipo: 'diagnostico', status: 'consolidado', data_inicio: '2027-01-07', horas: 2 }];
  const p = porModalidade(mk({ assessorias: [a, m], diagnosticos: dg }), '2027-01-01', '2027-01-31');
  const g = (id) => p.find(x => x.id === id);
  assert.equal(g('BP').horas, 6); assert.equal(g('BP').pct, 60); assert.equal(g('BP').planejadas, 50);
  assert.equal(g('MOVER').pct, 20); assert.equal(g('DIAGNOSTICO').atendimentos, 1); assert.equal(g('TREINAMENTO').horas, 0);
});

test('banco de horas: gerado (deslocamento de assessoria), compensado, saldo, pendência — sem apagar/transportar', () => {
  const a = ass({ data: { visitas: [
    { dataISO: '2027-01-05', horasNoDia: 8, deslocamentoHoras: 2 }, { dataISO: '2027-01-12', horasNoDia: 8, deslocamentoHoras: 2 },
    { dataISO: '2027-02-02', horasNoDia: 8, deslocamentoHoras: 1 }] } });
  const aulas = [{ id: '1', treinamento_id: 't', data_iso: '2027-01-06', instrutor_id: EU, horas_planejadas: 8, realizada: true, horas_realizadas: 8, deslocamento_realizado: 2 }];
  const l = mk({ assessorias: [a], aulas, treinamentos: [{ id: 't', status: 'em_andamento' }] });
  const comp = [{ data_iso: '2027-01-20', horas: 2 }, { data_iso: '2027-02-10', horas: 8 }];
  const b = bancoMensal(l, comp, 2027, '2027-03-10');
  assert.equal(b.meses[0].gerado, 4, 'deslocamento de treinamento não gera banco');
  assert.equal(b.meses[0].compensado, 2); assert.equal(b.meses[0].saldo, 2); assert.equal(b.meses[0].pendente, 2);
  assert.equal(b.meses[0].pendenciaEmMesEncerrado, true);
  assert.equal(b.meses[1].saldo, -7); assert.equal(b.meses[1].pendente, 0); assert.equal(b.meses[1].excedenteCompensado, 7);
  assert.equal(b.mesesComPendencia, 1);
  assert.equal(bancoAcumulado(l, comp).saldo, 0); // 5 gerados - 10 compensados, piso em zero (mesma fórmula do painel)
  assert.equal(bancoAcumulado(l, [{ data_iso: '2027-01-20', horas: 2 }]).saldo, 3);
  // compensação sem horas explícitas segue o padrão do sistema (8h)
  assert.equal(bancoMensal([], [{ data_iso: '2027-01-20' }], 2027, HOJE).meses[0].compensado, 8);
});

test('banco: dias com deslocamento acima de 2h são sinalizados (dado a conferir)', () => {
  const a = ass({ data: { visitas: [{ dataISO: '2027-01-05', horasNoDia: 4, deslocamentoHoras: 2 }, { dataISO: '2027-01-05', horasNoDia: 4, deslocamentoHoras: 1 }, { dataISO: '2027-01-06', horasNoDia: 4, deslocamentoHoras: 2 }] } });
  assert.deepEqual(diasAcimaDoLimite(mk({ assessorias: [a] }), '2027-01-01', '2027-01-31'), [{ dataISO: '2027-01-05', horas: 3 }]);
});

test('resumo por atendimento agrupa por empresa+atendimento e ordena por horas', () => {
  const a = ass({ data: { visitas: [{ dataISO: '2027-01-05', horasNoDia: 4 }, { dataISO: '2027-01-12', horasNoDia: 4 }] } });
  const b = ass({ id: 'a2', nome: 'Outra', cliente_nome: 'Beta', data: { visitas: [{ dataISO: '2027-01-06', horasNoDia: 9 }] } });
  const r = resumoPorAtendimento(mk({ assessorias: [a, b] }), '2027-01-01', '2027-01-31');
  assert.equal(r[0].empresa, 'Beta'); assert.equal(r[1].horas, 8); assert.equal(r[1].registros, 2);
});

test('relatório mensal/anual: textos usam só números reais', () => {
  const a = ass({ data: { visitas: [{ dataISO: '2027-01-05', horasNoDia: 120, deslocamentoHoras: 2 }], visitasPlanejadas: [{ dataISO: '2027-01-25', horas: 10 }] } });
  const l = mk({ assessorias: [a] });
  const r = resumoMes(l, 2027, 1, HOJE), mods = porModalidade(l, '2027-01-01', '2027-01-31');
  const bm = bancoMensal(l, [], 2027, HOJE);
  const m = resumoTextoMensal({ rotuloMes: 'janeiro/2027', r, modalidades: mods, banco: bm.meses[0] }).join(' ');
  assert.match(m, /120h/); assert.match(m, /83,3%/); assert.match(m, /4,8h acima/); assert.match(m, /B\+P/); assert.match(m, /2h pendentes/);
  const an = resumoAno(l, 2027, '2027-03-01');
  const t = resumoTextoAnual({ ano: 2027, a: an, modalidades: porModalidade(l, '2027-01-01', '2027-12-31'), banco: bm }).join(' ');
  assert.match(t, /120h/); assert.match(t, /1 de 2 mês/); assert.ok(!/NaN|undefined/.test(m + t));
});

test('usuário autenticado: linhas de outro consultor nunca entram, mesmo se vierem na lista', () => {
  const alheia = ass({ id: 'z', owner_id: OUTRO, data: { visitas: [{ dataISO: '2027-01-05', horasNoDia: 8 }] } });
  const aulas = [{ id: '9', treinamento_id: 't', data_iso: '2027-01-05', instrutor_id: OUTRO, horas_planejadas: 8, realizada: true, horas_realizadas: 8 }];
  const l = mk({ assessorias: [alheia], aulas, treinamentos: [{ id: 't', status: 'em_andamento' }] });
  assert.equal(l.length, 0);
});
