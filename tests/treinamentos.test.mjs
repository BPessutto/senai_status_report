// Testes unitários das regras puras de Treinamentos. Rodar: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../js/treinamentos.js';

const A = 'a', B = 'b';
const plan = (data, id, h, d = 0) => ({ data_iso: data, instrutor_id: id, instrutor_nome: id.toUpperCase(), horas_planejadas: h, deslocamento_planejado: d, realizada: false });
const real = (data, id, h, d = 0, hp = h) => ({ ...plan(data, id, hp), realizada: true, horas_realizadas: h, deslocamento_realizado: d });

test('exemplo 1: um instrutor, 16h, 2 x 8h planejadas', () => {
  const aulas = [plan('2027-02-08', A, 8), plan('2027-02-09', A, 8)];
  assert.deepEqual(T.resumoHoras(16, aulas), { carga: 16, planejado: 16, realizado: 0, aPlanejar: 0, excedeu: false });
});
test('exemplo 1: depois de realizar, sai de planejado e vai pra realizado (sem dupla contagem)', () => {
  const aulas = [real('2027-02-08', A, 8), real('2027-02-09', A, 8)];
  assert.deepEqual(T.resumoHoras(16, aulas), { carga: 16, planejado: 0, realizado: 16, aPlanejar: 0, excedeu: false });
});
test('meio realizado, meio planejado', () => {
  const r = T.resumoHoras(16, [real('2027-02-08', A, 8), plan('2027-02-09', A, 8)]);
  assert.equal(r.planejado, 8); assert.equal(r.realizado, 8); assert.equal(r.aPlanejar, 0);
});
test('exemplo 2: dois instrutores 8h na mesma data = 16h de trabalho', () => {
  const r = T.resumoHoras(32, [plan('2027-02-08', A, 8), plan('2027-02-08', B, 8)]);
  assert.equal(r.planejado, 16); assert.equal(r.aPlanejar, 16);
});
test('a planejar nunca fica negativo e sinaliza excesso', () => {
  const r = T.resumoHoras(8, [plan('2027-02-08', A, 8), plan('2027-02-09', A, 8)]);
  assert.equal(r.aPlanejar, 0); assert.equal(r.excedeu, true);
});
test('realizado diferente do planejado: conta o realizado', () => {
  const r = T.resumoHoras(16, [real('2027-02-08', A, 6, 0, 8)]);
  assert.equal(r.realizado, 6); assert.equal(r.planejado, 0); assert.equal(r.aPlanejar, 10);
});
test('sem aulas', () => assert.deepEqual(T.resumoHoras(20, []), { carga: 20, planejado: 0, realizado: 0, aPlanejar: 20, excedeu: false }));
test('ponto flutuante não vaza', () => {
  assert.equal(T.resumoHoras(1, [plan('2027-02-08', A, 0.1), plan('2027-02-09', A, 0.2)]).planejado, 0.3);
});

test('resumoPorInstrutor: realização de um não entra na conta do outro', () => {
  const r = T.resumoPorInstrutor([real('2027-02-08', A, 8, 1), plan('2027-02-08', B, 8, 0.5)]);
  const a = r.find(x => x.instrutorId === A), b = r.find(x => x.instrutorId === B);
  assert.equal(a.realizado, 8); assert.equal(a.planejado, 0); assert.equal(a.deslocRealizado, 1);
  assert.equal(b.realizado, 0); assert.equal(b.planejado, 8); assert.equal(b.deslocPlanejado, 0.5);
});
test('resumoPorInstrutor: conta apagada (id nulo) segue agrupada pelo nome', () => {
  const r = T.resumoPorInstrutor([{ ...real('2027-02-08', A, 8), instrutor_id: null, instrutor_nome: 'Dani' }]);
  assert.equal(r.length, 1); assert.equal(r[0].nome, 'Dani'); assert.equal(r[0].realizado, 8);
});

test('montarLinhasAula: várias datas x dois instrutores, deslocamento por pessoa', () => {
  const { novas, duplicadas } = T.montarLinhasAula({
    treinamentoId: 't', datas: new Set(['2027-02-09', '2027-02-08']),
    participantes: [{ id: A, nome: 'A', horas: 8, deslocamento: 1 }, { id: B, nome: 'B', horas: 4, deslocamento: 0 }],
    existentes: [],
  });
  assert.equal(novas.length, 4); assert.equal(duplicadas.length, 0);
  assert.deepEqual(novas.map(n => n.data_iso), ['2027-02-08', '2027-02-08', '2027-02-09', '2027-02-09']);
  assert.equal(novas.find(n => n.instrutor_id === B).deslocamento_planejado, 0);
  assert.equal(novas.find(n => n.instrutor_id === A).deslocamento_planejado, 1);
});
test('montarLinhasAula: não duplica nem sobrescreve alocação existente', () => {
  const { novas, duplicadas } = T.montarLinhasAula({
    treinamentoId: 't', datas: ['2027-02-08'], participantes: [{ id: A, nome: 'A', horas: 8 }, { id: B, nome: 'B', horas: 8 }],
    existentes: [real('2027-02-08', A, 8)],
  });
  assert.equal(novas.length, 1); assert.equal(novas[0].instrutor_id, B);
  assert.equal(duplicadas.length, 1); assert.equal(duplicadas[0].instrutor_id, A);
});

test('validarTreinamento: obrigatórios e coerência de datas', () => {
  assert.equal(T.validarTreinamento({ empresa: 'X', nome: 'Y', carga: '16' }).ok, true);
  const v = T.validarTreinamento({ empresa: ' ', nome: '', carga: '0', dataInicio: '2027-02-10', dataFim: '2027-02-01' });
  assert.deepEqual(Object.keys(v.erros).sort(), ['carga', 'dataFim', 'empresa', 'nome']);
  assert.equal(T.validarTreinamento({ empresa: 'X', nome: 'Y', carga: '1000', dataFim: '2027-01-01' }).ok, true, 'sem limite 200/400/600 e data final isolada vale');
  assert.equal(T.validarTreinamento({ empresa: 'X', nome: 'Y', carga: '7,5' }).ok, true, 'aceita vírgula');
  assert.equal(T.validarTreinamento({ empresa: 'X', nome: 'Y', carga: 'abc' }).ok, false);
});
test('validarDeslocamento: vazio = 0, até 2h', () => {
  assert.deepEqual(T.validarDeslocamento(''), { ok: true, valor: 0 });
  assert.equal(T.validarDeslocamento('2').ok, true);
  assert.equal(T.validarDeslocamento('2,5').ok, false);
  assert.equal(T.validarDeslocamento('-1').ok, false);
});
test('validarParticipantes', () => {
  assert.equal(T.validarParticipantes([]).ok, false);
  assert.equal(T.validarParticipantes([{ id: A, nome: 'A', horas: '' }]).ok, false);
  assert.equal(T.validarParticipantes([{ id: A, nome: 'A', horas: '8', deslocamento: '3' }]).ok, false);
  assert.equal(T.validarParticipantes([{ id: A, nome: 'A', horas: '8', deslocamento: '1' }]).ok, true);
});

test('remover instrutor: só sem aulas planejadas pendentes; realizadas não impedem', () => {
  assert.equal(T.podeRemoverInstrutor([real('2027-02-08', B, 8)], B), true);
  assert.equal(T.podeRemoverInstrutor([real('2027-02-08', B, 8), plan('2027-02-09', B, 8)], B), false);
  assert.equal(T.podeRemoverInstrutor([plan('2027-02-09', A, 8)], B), true);
});
test('pendenciasConclusao é só informativa', () => {
  assert.equal(T.pendenciasConclusao(16, [real('2027-02-08', A, 16)]).temPendencia, false);
  const p = T.pendenciasConclusao(16, [real('2027-02-08', A, 8), plan('2027-02-09', A, 4)]);
  assert.equal(p.temPendencia, true); assert.equal(p.aulasPlanejadasPendentes, 1); assert.equal(p.horasAPlanejar, 4);
});
test('estadoDoDia', () => {
  const hoje = '2027-02-10';
  assert.equal(T.estadoDoDia([plan('2027-02-12', A, 8)], hoje), 'planejada');
  assert.equal(T.estadoDoDia([plan('2027-02-08', A, 8)], hoje), 'atrasada');
  assert.equal(T.estadoDoDia([real('2027-02-08', A, 8)], hoje), 'realizada');
  assert.equal(T.estadoDoDia([real('2027-02-08', A, 8), plan('2027-02-08', B, 8)], hoje), 'parcial');
});
test('aulasDoInstrutor filtra só as linhas da pessoa', () => {
  const r = T.aulasDoInstrutor([plan('2027-02-08', A, 8), plan('2027-02-08', B, 8)], B);
  assert.equal(r.length, 1); assert.equal(r[0].instrutor_id, B);
});
test('status', () => {
  assert.equal(T.statusLabel('em_andamento'), 'Em andamento');
  assert.equal(T.statusAtivo('planejado'), true); assert.equal(T.statusAtivo('concluido'), false);
  assert.equal(T.statusEncerrado('cancelado'), true);
});
