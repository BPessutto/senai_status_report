import test from 'node:test';
import assert from 'node:assert/strict';
import { consultoresDaData, textoConsultores } from '../js/planejamento.js';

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
