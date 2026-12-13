// node --test tests/banco-compensacoes.test.mjs   — banco previsto/gerado x compensação planejada/realizada
import test from 'node:test';
import assert from 'node:assert/strict';
import { montarAtendimentos, bancoMensal, bancoAcumulado, bancoPrevistoPorDia, bancoPrevistoNoPeriodo, compPlanejada, compRealizada } from '../js/meu-dashboard.js';

const EU = 'u-eu', HOJE = '2027-07-10';
const ass = (id, visitas = [], plan = [], extra = {}) => ({ id, owner_id: EU, programa: 'BP', nome: 'N' + id, cliente_nome: 'C' + id, ativo: true, ...extra, data: { visitas, visitasPlanejadas: plan } });
const mk = (assessorias, hoje = HOJE) => montarAtendimentos({ userId: EU, hoje, assessorias });
const plan = (d, desloc, h = 8) => ({ id: 'p' + d, dataISO: d, horas: h, deslocamentoHoras: desloc });
const vis = (d, desloc, h = 8) => ({ id: 'v' + d, dataISO: d, horasNoDia: h, deslocamentoHoras: desloc });
const comp = (d, horas, status) => ({ id: 'c' + d, data_iso: d, horas, ...(status ? { status } : {}) });
const jul = (b) => b.meses[6];

test('1) banco planejado sem compensação: falta planejar tudo', () => {
  const m = jul(bancoMensal(mk([ass('1', [], [plan('2027-07-15', 2), plan('2027-07-20', 2)])]), [], 2027, HOJE));
  assert.equal(m.planejado, 4); assert.equal(m.compPlan, 0); assert.equal(m.saldoProjetado, 4); assert.equal(m.faltaPlanejar, 4); assert.equal(m.excessoPlanejado, 0);
  assert.equal(m.saldo, 0); assert.equal(m.gerado, 0);
});
test('2) compensação planejada parcial: reduz só o saldo projetado, nunca o efetivo', () => {
  const l = mk([ass('1', [vis('2027-07-02', 2)], [plan('2027-07-15', 2), plan('2027-07-20', 2)])]);
  const m = jul(bancoMensal(l, [comp('2027-07-25', 3, 'PLANEJADA')], 2027, HOJE));
  assert.equal(m.gerado, 2); assert.equal(m.planejado, 4); assert.equal(m.compPlan, 3); assert.equal(m.compensado, 0);
  assert.equal(m.bancoProjetado, 6); assert.equal(m.compProjetada, 3); assert.equal(m.saldoProjetado, 3); assert.equal(m.faltaPlanejar, 3);
  assert.equal(m.saldo, 2); assert.equal(m.pendente, 2); // efetivo intacto
});
test('3) compensação planejada integral: saldo projetado zero, nada a planejar', () => {
  const m = jul(bancoMensal(mk([ass('1', [], [plan('2027-07-15', 2), plan('2027-07-20', 2)])]), [comp('2027-07-28', 4, 'PLANEJADA')], 2027, HOJE));
  assert.equal(m.saldoProjetado, 0); assert.equal(m.faltaPlanejar, 0); assert.equal(m.excessoPlanejado, 0);
});
test('7) compensação acima do banco previsto: negativo visível como excesso', () => {
  const m = jul(bancoMensal(mk([ass('1', [], [plan('2027-07-15', 2)])]), [comp('2027-07-28', 8, 'PLANEJADA')], 2027, HOJE));
  assert.equal(m.saldoProjetado, -6); assert.equal(m.excessoPlanejado, 6); assert.equal(m.faltaPlanejar, 0);
});
test('4/5/6) confirmação: a MESMA linha passa de planejada para realizada, sem duplicar', () => {
  const l = mk([ass('1', [vis('2027-07-02', 2)], [plan('2027-07-15', 2)])]);
  const antes = [{ id: 'c1', data_iso: '2027-07-09', horas: 2, status: 'PLANEJADA' }];
  const depois = [{ id: 'c1', data_iso: '2027-07-09', horas: 2, status: 'REALIZADA' }]; // mesmo id
  const a = jul(bancoMensal(l, antes, 2027, HOJE)), d = jul(bancoMensal(l, depois, 2027, HOJE));
  assert.equal(a.compPlan, 2); assert.equal(a.compensado, 0); assert.equal(a.saldo, 2); assert.equal(a.saldoProjetado, 2);
  assert.equal(d.compPlan, 0); assert.equal(d.compensado, 2); assert.equal(d.saldo, 0); assert.equal(d.saldoProjetado, 2); // projetado não muda ao confirmar
  assert.equal(a.compProjetada, d.compProjetada); // nunca contada duas vezes
});
test('12) registros antigos (sem status) são REALIZADA e reduzem o saldo efetivo como sempre', () => {
  const antigo = [{ id: 'x', data_iso: '2027-07-05', horas: 8 }, { id: 'y', data_iso: '2027-07-06' }]; // 'horas' ausente = 8
  assert.ok(compRealizada(antigo[0]) && !compPlanejada(antigo[0]));
  const l = mk([ass('1', [vis('2027-07-02', 2)])]);
  const m = jul(bancoMensal(l, antigo, 2027, HOJE));
  assert.equal(m.compensado, 16); assert.equal(m.compPlan, 0); assert.equal(m.saldo, -14);
  assert.equal(bancoAcumulado(l, antigo).compensado, 16);
});
test('bancoAcumulado ignora compensação planejada', () => {
  const l = mk([ass('1', [vis('2027-07-02', 2)])]);
  assert.equal(bancoAcumulado(l, [comp('2027-07-20', 2, 'PLANEJADA')]).compensado, 0);
  assert.equal(bancoAcumulado(l, [comp('2027-07-20', 2, 'PLANEJADA')]).saldo, 2);
});
test('8/9) vários atendimentos no mesmo dia: limite conjunto de 2h na previsão', () => {
  const l = mk([ass('1', [], [plan('2027-07-15', 1.5)]), ass('2', [], [plan('2027-07-15', 1.5)]), ass('3', [], [plan('2027-07-16', 1)])]);
  assert.equal(jul(bancoMensal(l, [], 2027, HOJE)).planejado, 3); // 2 (dia 15, limitado) + 1 (dia 16)
});
test('9) deslocamento já realizado no dia consome o limite conjunto', () => {
  const l = mk([ass('1', [vis('2027-07-15', 1.5)]), ass('2', [], [plan('2027-07-15', 2)])], '2027-07-15');
  const d = bancoPrevistoPorDia(l, '2027-07-01', '2027-07-31');
  assert.equal(d.length, 1); assert.equal(d[0].jaGerado, 1.5); assert.equal(d[0].previsto, 0.5);
  const cheio = mk([ass('1', [vis('2027-07-15', 3)]), ass('2', [], [plan('2027-07-15', 2)])], '2027-07-15');
  assert.equal(bancoPrevistoNoPeriodo(cheio, '2027-07-01', '2027-07-31'), 0); // realizado já passou das 2h
  assert.equal(jul(bancoMensal(cheio, [], 2027, '2027-07-15')).gerado, 3); // o gerado continua integral (regra existente)
});
test('sem duplicidade deslocamento: planejado que virou realizado sai da previsão e entra no gerado', () => {
  const l = mk([ass('1', [vis('2027-07-05', 1.5)], [plan('2027-07-05', 1.5), plan('2027-07-12', 1)])], '2027-07-10');
  const m = jul(bancoMensal(l, [], 2027, '2027-07-10'));
  assert.equal(m.gerado, 1.5); assert.equal(m.planejado, 1); assert.equal(m.bancoProjetado, 2.5);
});
test('10) compensação em mês diferente da geração: cada mês fecha por si, nada é transportado', () => {
  const l = mk([ass('1', [vis('2027-06-10', 2)], [plan('2027-07-15', 2)])], '2027-06-20');
  const b = bancoMensal(l, [comp('2027-07-03', 2, 'REALIZADA')], 2027, '2027-06-20');
  assert.equal(b.meses[5].gerado, 2); assert.equal(b.meses[5].compensado, 0); assert.equal(b.meses[5].saldo, 2);
  assert.equal(b.meses[6].compensado, 2); assert.equal(b.meses[6].saldo, -2); assert.equal(b.meses[6].saldoProjetado, 0); // jul: 2 previsto − 2 comp
  assert.equal(b.meses[5].saldoProjetado, 2); // junho NÃO é abatido pela compensação de julho
});
test('11) pendência em mês encerrado é preservada e sinalizada; planejada não a quita', () => {
  const l = mk([ass('1', [vis('2027-05-10', 2)])], '2027-07-10');
  const b = bancoMensal(l, [comp('2027-05-28', 2, 'PLANEJADA')], 2027, '2027-07-10');
  assert.equal(b.meses[4].status, 'encerrado'); assert.equal(b.meses[4].pendenciaEmMesEncerrado, true); assert.equal(b.meses[4].saldo, 2);
  assert.equal(b.meses[4].saldoProjetado, 0); // projetado reflete a intenção, efetivo segue pendente
  assert.equal(b.mesesComPendencia, 1);
});
test('13) outro consultor: banco e previsão só do usuário da sessão', () => {
  const dele = ass('1', [{ ...vis('2027-07-02', 2), participantes: [{ consultorId: 'u-outro', nome: 'O', horas: 8 }] }], [{ ...plan('2027-07-20', 2), participantes: [{ consultorId: 'u-outro', nome: 'O', horas: 8 }] }], { owner_id: 'u-outro' });
  const m = jul(bancoMensal(mk([dele]), [], 2027, HOJE));
  assert.equal(m.gerado, 0); assert.equal(m.planejado, 0);
});
test('meses sem registros e ano futuro: 12 meses zerados; totais coerentes', () => {
  const v = bancoMensal([], [], 2030, HOJE);
  assert.equal(v.meses.length, 12); assert.ok(v.meses.every(m => m.planejado === 0 && m.saldoProjetado === 0 && m.faltaPlanejar === 0));
  const l = mk([ass('1', [], [plan('2030-03-12', 2), plan('2030-09-10', 1)])]);
  const b = bancoMensal(l, [comp('2030-03-20', 2, 'PLANEJADA')], 2030, HOJE);
  assert.equal(b.planejado, 3); assert.equal(b.compPlan, 2); assert.equal(b.gerado, 0); assert.equal(b.compensado, 0);
  assert.equal(b.meses[2].saldoProjetado, 0); assert.equal(b.meses[8].saldoProjetado, 1);
});
