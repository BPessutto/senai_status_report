import test from 'node:test';
import assert from 'node:assert/strict';
import { consultoresDaData, textoConsultores, linhasTooltipVisitas, deslocamentoDaEntrada } from '../js/planejamento.js';

const nomeDe = id => ({ b: 'Bernardo', i: 'Igor' }[id] || 'Consultor');
const txt = (e, dono = 'b') => textoConsultores(consultoresDaData(e, dono, nomeDe));

test('um consultor (Igor) em janeiro', () => {
  assert.equal(txt([{ dataISO: '2027-01-12', horas: 8, participantes: [{ consultorId: 'i', nome: 'Igor', horas: 8 }] }]), 'Igor (8h)');
});
test('dois consultores em fevereiro, horas individuais sem somar', () => {
  const l = consultoresDaData([{ horas: 16, participantes: [{ consultorId: 'b', nome: 'Bernardo', horas: 8 }, { consultorId: 'i', nome: 'Igor', horas: 8 }] }], 'b', nomeDe);
  assert.deepEqual(l.map(c => [c.nome, c.horas]), [['Bernardo', 8], ['Igor', 8]]);
  assert.equal(textoConsultores(l), 'Bernardo (8h), Igor (8h)');
});
test('datas distintas da mesma assessoria têm consultores distintos', () => {
  const jan = { dataISO: '2027-01-12', horas: 8, participantes: [{ consultorId: 'i', nome: 'Igor', horas: 8 }] };
  const fev = { dataISO: '2027-02-09', horas: 12, participantes: [{ consultorId: 'b', nome: 'Bernardo', horas: 4 }, { consultorId: 'i', nome: 'Igor', horas: 8 }] };
  assert.equal(txt([jan]), 'Igor (8h)');
  assert.equal(txt([fev]), 'Bernardo (4h), Igor (8h)');
});
test('sem participantes = dono; sem dono resolvível = A definir', () => {
  assert.equal(txt([{ horas: 8 }]), 'Bernardo (8h)');
  assert.equal(textoConsultores(consultoresDaData([{ horas: 8 }], null, nomeDe)), 'A definir');
  assert.equal(textoConsultores(consultoresDaData([], 'b', nomeDe)), 'A definir');
  assert.equal(textoConsultores(consultoresDaData([{ horas: 8, participantes: [] }], null, nomeDe)), 'A definir');
});
test('visitas realizadas (horasNoDia) e duas na mesma data somam por consultor', () => {
  assert.equal(txt([{ horasNoDia: 4, participantes: [{ consultorId: 'i', nome: 'Igor', horas: 4 }] }, { horasNoDia: 4, participantes: [{ consultorId: 'i', nome: 'Igor', horas: 4 }] }]), 'Igor (8h)');
  assert.equal(txt([{ horasNoDia: 6 }]), 'Bernardo (6h)');
});
test('sem nome no snapshot usa a lista; não muta a entrada', () => {
  const e = [{ horas: 8, participantes: [{ consultorId: 'i', horas: 8 }] }];
  const antes = JSON.stringify(e);
  assert.equal(txt(e), 'Igor (8h)');
  assert.equal(JSON.stringify(e), antes);
});

const ig = h => ({ consultorId: 'i', nome: 'Igor', horas: h });
const bn = h => ({ consultorId: 'b', nome: 'Bernardo', horas: h });
const lin = (e, t) => linhasTooltipVisitas(e, t, 'b', nomeDe);

test('deslocamento planejado vem de deslocamentoHoras e é marcado como previsto', () => {
  assert.deepEqual(lin([{ horas: 8, deslocamentoHoras: 1.5, participantes: [ig(8)] }], 'planejada'),
    ['Deslocamento por dia: 1,5h (previsto)', 'Consultores: Igor (8h)']);
});
test('deslocamento realizado, sem sufixo; não confunde com horas de atendimento', () => {
  const l = lin([{ horasNoDia: 8, deslocamentoHoras: 2, participantes: [bn(4), ig(4)] }], 'realizada');
  assert.equal(l[0], 'Deslocamento por dia: 2h'); // 1x por visita, não por consultor
  assert.equal(l[1], 'Consultores: Bernardo (4h), Igor (4h)');
});
test('sem deslocamento = 0h; ausência de dados', () => {
  assert.equal(lin([{ horas: 8 }], 'realizada')[0], 'Deslocamento por dia: 0h');
  assert.equal(deslocamentoDaEntrada({ deslocamentoHoras: 'x' }), 0);
  assert.deepEqual(lin([], 'planejada'), ['Deslocamento por dia: 0h (previsto)', 'Consultores: A definir']);
  assert.deepEqual(lin(undefined, 'realizada'), ['Deslocamento por dia: 0h', 'Consultores: A definir']);
});
test('duas visitas na mesma data: nenhuma escondida, nada misturado', () => {
  const l = lin([
    { horasNoDia: 4, deslocamentoHoras: 1, participantes: [ig(4)] },
    { horasNoDia: 4, deslocamentoHoras: 0.5, participantes: [bn(4)] }
  ], 'realizada');
  assert.deepEqual(l, [
    'Deslocamento por dia: 1,5h',
    'Visitas nesta data: 2',
    'Visita 1: Igor (4h) — deslocamento 1h',
    'Visita 2: Bernardo (4h) — deslocamento 0,5h'
  ]);
});
