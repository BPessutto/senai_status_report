// node --test tests/meu-dashboard-ferias.test.mjs   (também com TZ=America/Sao_Paulo e TZ=Pacific/Kiritimati)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  diasCorridosNoIntervalo, diasUteisNoIntervalo, diasUteisDoMes, diasUteisFeriasNoMes, capacidadeDoMes,
  validarPeriodoFerias, atendimentosEmFerias, proximasFerias, montarAtendimentos, resumoMes, resumoAno,
  porModalidade, bancoMensal, resumoTextoMensal, resumoTextoAnual, fmtPct,
} from '../js/meu-dashboard.js';

const EU = 'u-eu', HOJE = '2027-06-15';
const F = (i, f, id = 'f') => ({ id: id + i, data_inicio: i, data_fim: f });
const ass = (visitas = [], plan = []) => ({ id: 'a1', owner_id: EU, programa: 'BP', nome: 'B+P', cliente_nome: 'Alfa', ativo: true, data: { visitas, visitasPlanejadas: plan } });
const mk = (visitas, plan, hoje = HOJE) => montarAtendimentos({ userId: EU, hoje, assessorias: [ass(visitas, plan)] });
// Fevereiro/2027 começa numa segunda e tem 28 dias = exatamente 20 dias úteis (o exemplo da especificação).

test('dias úteis: seg-sex, fim inclusivo, sem feriados', () => {
  assert.equal(diasUteisDoMes(2027, 2), 20);
  assert.equal(diasUteisDoMes(2027, 1), 21); // 1/1/2027 é sexta; feriado NÃO é descontado
  assert.equal(diasUteisNoIntervalo('2027-02-01', '2027-02-01'), 1);
  assert.equal(diasCorridosNoIntervalo('2027-01-05', '2027-01-15'), 11);
  assert.equal(diasUteisNoIntervalo('2027-01-05', '2027-01-15'), 9);
  assert.equal(diasUteisNoIntervalo('2027-02-10', '2027-02-01'), 0);
});

test('1) mês sem férias: 144h, meta 115,2h', () => {
  const c = capacidadeDoMes([], 2027, 2);
  assert.equal(c.capacidade, 144); assert.equal(c.meta, 115.2); assert.equal(c.descontada, 0); assert.equal(c.semCapacidade, false);
});
test('2) um dia útil de férias: 144 x 19/20 = 136,8h', () => {
  const c = capacidadeDoMes([F('2027-02-03', '2027-02-03')], 2027, 2);
  assert.equal(c.diasUteisFerias, 1); assert.equal(c.capacidade, 136.8); assert.equal(c.meta, 109.44);
});
test('3) cinco dias úteis: 108h', () => assert.equal(capacidadeDoMes([F('2027-02-01', '2027-02-05')], 2027, 2).capacidade, 108));
test('4) dez dias úteis: 72h e meta 57,6h (exemplo da especificação)', () => {
  const c = capacidadeDoMes([F('2027-02-01', '2027-02-12')], 2027, 2);
  assert.equal(c.diasUteisFerias, 10); assert.equal(c.capacidade, 72); assert.equal(c.meta, 57.6); assert.equal(c.descontada, 72);
});
test('5) mês inteiro de férias: capacidade 0 e ocupação N/A (sem divisão por zero)', () => {
  const fer = [F('2027-02-01', '2027-02-28')];
  const c = capacidadeDoMes(fer, 2027, 2); assert.equal(c.capacidade, 0); assert.equal(c.semCapacidade, true); assert.equal(c.meta, 0);
  const r = resumoMes(mk([]), 2027, 2, HOJE, fer);
  assert.equal(r.ocupRealizada, null); assert.equal(r.ocupComprometida, null); assert.equal(r.atingiuMeta, null);
  assert.equal(r.restanteMeta, 0); assert.equal(fmtPct(r.ocupRealizada), 'N/A');
  assert.ok(!JSON.stringify(r).includes('NaN') && !JSON.stringify(r).includes('Infinity'));
});
test('6) férias que começam no sábado não contam o fim de semana', () => {
  assert.equal(diasUteisNoIntervalo('2027-02-06', '2027-02-10'), 3); // sáb 6 .. qua 10
  assert.equal(capacidadeDoMes([F('2027-02-06', '2027-02-10')], 2027, 2).diasUteisFerias, 3);
});
test('7) férias que terminam no domingo', () => assert.equal(diasUteisNoIntervalo('2027-02-01', '2027-02-07'), 5));
test('8) atravessa dois meses: dias úteis distribuídos em cada mês', () => {
  const fer = [F('2027-01-25', '2027-02-05')];
  assert.equal(diasUteisFeriasNoMes(fer, 2027, 1), 5); assert.equal(diasUteisFeriasNoMes(fer, 2027, 2), 5);
  assert.equal(capacidadeDoMes(fer, 2027, 2).capacidade, 108);
});
test('9) atravessa dois anos (20/12/2027 a 10/01/2028)', () => {
  const fer = [F('2027-12-20', '2028-01-10')];
  assert.equal(diasUteisFeriasNoMes(fer, 2027, 12), 10); assert.equal(diasUteisFeriasNoMes(fer, 2028, 1), 6);
  assert.equal(diasUteisFeriasNoMes(fer, 2027, 11), 0); assert.equal(diasUteisFeriasNoMes(fer, 2028, 2), 0);
});
test('10) ano bissexto: fevereiro/2028 tem 29 dias e 21 úteis; 29/02 conta', () => {
  assert.equal(diasUteisDoMes(2028, 2), 21);
  assert.equal(diasUteisFeriasNoMes([F('2028-02-29', '2028-02-29')], 2028, 2), 1); // terça
  assert.equal(capacidadeDoMes([F('2028-02-01', '2028-02-29')], 2028, 2).semCapacidade, true);
  assert.equal(diasCorridosNoIntervalo('2028-02-28', '2028-03-01'), 3);
});
test('11) períodos separados no mesmo mês somam', () => {
  const fer = [F('2027-02-01', '2027-02-05', 'a'), F('2027-02-15', '2027-02-19', 'b')];
  const c = capacidadeDoMes(fer, 2027, 2); assert.equal(c.diasUteisFerias, 10); assert.equal(c.capacidade, 72);
});
test('12) sobreposição: validação com mensagem e dia nunca descontado duas vezes', () => {
  const ex = [{ id: 'x', data_inicio: '2027-02-01', data_fim: '2027-02-10' }];
  assert.match(validarPeriodoFerias({ data_inicio: '2027-02-10', data_fim: '2027-02-12' }, ex), /sobrep/);
  assert.match(validarPeriodoFerias({ data_inicio: '2027-01-20', data_fim: '2027-02-01' }, ex), /sobrep/);
  assert.equal(validarPeriodoFerias({ data_inicio: '2027-02-11', data_fim: '2027-02-12' }, ex), null);
  assert.equal(validarPeriodoFerias({ data_inicio: '2027-02-05', data_fim: '2027-02-06' }, ex, 'x'), null, 'editar o próprio período não conflita');
  // mesmo que dois períodos se sobreponham nos dados, cada dia útil conta UMA vez
  const dup = [F('2027-02-01', '2027-02-05', 'a'), F('2027-02-03', '2027-02-08', 'b')];
  assert.equal(diasUteisFeriasNoMes(dup, 2027, 2), 6); // 1..5 + 8
});
test('validação de datas', () => {
  assert.match(validarPeriodoFerias({ data_inicio: '', data_fim: '2027-02-01' }), /inicial/);
  assert.match(validarPeriodoFerias({ data_inicio: '2027-02-01', data_fim: '' }), /final/);
  assert.match(validarPeriodoFerias({ data_inicio: '2027-02-30', data_fim: '2027-03-01' }), /inválida/);
  assert.match(validarPeriodoFerias({ data_inicio: '2027-02-10', data_fim: '2027-02-01' }), /anterior/);
});
test('13-16) capacidade, meta, ocupação realizada e comprometida com a capacidade ajustada', () => {
  const fer = [F('2027-02-01', '2027-02-12')]; // 72h / meta 57,6h
  const l = mk([{ id: 'v', dataISO: '2027-02-17', horasNoDia: 64 }], [{ id: 'p', dataISO: '2027-06-20', horas: 8 }]);
  const r = resumoMes(l, 2027, 2, '2027-02-20', fer);
  assert.equal(r.capacidade, 72); assert.equal(r.meta, 57.6); assert.equal(r.capacidadeOriginal, 144); assert.equal(r.diasUteisFerias, 10);
  assert.equal(r.ocupRealizada, 88.89); assert.equal(r.atingiuMeta, true); assert.equal(r.restanteMeta, 0);
  const marco = resumoMes(mk([], [{ id: 'q', dataISO: '2027-03-22', horas: 36 }], '2027-03-01'), 2027, 3, '2027-03-01', [F('2027-03-01', '2027-03-12')]);
  assert.equal(marco.ocupComprometida, arred2(36 / (144 * 13 / 23) * 100)); // março/2027: 23 úteis, 10 em férias -> 13 disponíveis
  assert.equal(marco.ocupRealizada, 0);
});
const arred2 = (n) => Math.round(n * 100) / 100;
test('horas restantes = max(0, meta ajustada - realizado)', () => {
  const fer = [F('2027-02-01', '2027-02-12')];
  const r = resumoMes(mk([{ id: 'v', dataISO: '2027-02-17', horasNoDia: 20 }]), 2027, 2, '2027-02-20', fer);
  assert.equal(r.restanteMeta, 37.6);
});
test('férias não mudam horas realizadas, planejadas, deslocamento nem banco', () => {
  const vis = [{ id: 'v', dataISO: '2027-02-17', horasNoDia: 8, deslocamentoHoras: 2 }], pl = [{ id: 'p', dataISO: '2027-06-22', horas: 6 }];
  const sem = resumoMes(mk(vis, pl), 2027, 2, HOJE), com = resumoMes(mk(vis, pl), 2027, 2, HOJE, [F('2027-02-01', '2027-02-12')]);
  for (const k of ['realizado', 'planejado', 'atrasado', 'deslocRealizado', 'deslocPlanejado', 'nRealizados']) assert.equal(com[k], sem[k], k);
  const l = mk(vis, pl);
  assert.deepEqual(bancoMensal(l, [], 2027, HOJE), bancoMensal(l, [], 2027, HOJE)); // banco não recebe férias
});
test('17) capacidade zero com atendimentos preservados e sinalizados', () => {
  const fer = [F('2027-02-01', '2027-02-28')];
  const l = mk([{ id: 'v', dataISO: '2027-02-17', horasNoDia: 8 }]);
  const r = resumoMes(l, 2027, 2, HOJE, fer);
  assert.equal(r.realizado, 8); assert.equal(r.ocupRealizada, null); assert.equal(r.semCapacidade, true);
  assert.equal(atendimentosEmFerias(l, fer).length, 1);
  const txt = resumoTextoMensal({ rotuloMes: 'fevereiro/2027', r, modalidades: porModalidade(l, '2027-02-01', '2027-02-28'), banco: bancoMensal(l, [], 2027, HOJE).meses[1] }).join(' ');
  assert.match(txt, /sem capacidade/i); assert.match(txt, /conferir/); assert.ok(!/NaN|Infinity|null/.test(txt));
});
test('18) férias em mês com atendimentos realizados: dados preservados, só os do período são sinalizados', () => {
  const fer = [F('2027-02-08', '2027-02-12')];
  const l = mk([{ id: 'a', dataISO: '2027-02-03', horasNoDia: 8 }, { id: 'b', dataISO: '2027-02-09', horasNoDia: 4 }, { id: 'c', dataISO: '2027-02-13', horasNoDia: 4 }], [{ id: 'p', dataISO: '2027-06-17', horas: 2 }]);
  const r = resumoMes(l, 2027, 2, HOJE, fer);
  assert.equal(r.realizado, 16);
  assert.deepEqual(atendimentosEmFerias(l, fer).map(a => a.dataISO), ['2027-02-09', '2027-02-13'].filter(d => d <= '2027-02-12')); // sábado 13 fora do intervalo
});
test('19) anual com capacidades diferentes: soma, meta, ocupação e acumulado', () => {
  const fer = [F('2027-01-04', '2027-01-15')]; // jan: 21 úteis - 10 = 11 -> 75,43h
  const vis = [{ id: '1', dataISO: '2027-01-20', horasNoDia: 61 }, { id: '2', dataISO: '2027-02-10', horasNoDia: 120 }, { id: '3', dataISO: '2027-03-10', horasNoDia: 50 }];
  const a = resumoAno(mk(vis), 2027, '2027-04-10', fer);
  const capJan = 144 * 11 / 21;
  assert.equal(a.meses[0].capacidade, arred2(capJan)); assert.equal(a.meses[1].capacidade, 144); assert.equal(a.meses[2].capacidade, 144);
  assert.equal(a.total.capacidade, arred2(capJan + 144 * 11)); assert.equal(a.total.meta, arred2((capJan + 144 * 11) * 0.8));
  assert.equal(a.total.ocupRealizada, arred2(231 / (capJan + 144 * 11) * 100));
  assert.equal(a.total.capacidadeOriginal, 1728); assert.equal(a.total.diasUteisFerias, 10); assert.equal(a.total.comFerias, true);
  assert.equal(a.mesesAvaliados, 3); assert.equal(a.mesesNaMeta, 2); // jan 61 >= meta ajustada 60,34 (sim); fev 120 >= 115,2 (sim); mar 50 (não)
  assert.equal(a.ocupMesesEncerrados, arred2(231 / (capJan + 288) * 100)); // só meses encerrados; abril em curso e futuros não entram
  const semFer = resumoAno(mk(vis), 2027, '2027-04-10');
  assert.equal(semFer.total.capacidade, 1728); assert.equal(semFer.total.comFerias, false);
});
test('anual: mês inteiro de férias fica fora do acumulado e não conta como meta atingida/não atingida', () => {
  const fer = [F('2027-02-01', '2027-02-28')];
  const a = resumoAno(mk([{ id: '1', dataISO: '2027-01-12', horasNoDia: 120 }]), 2027, '2027-04-10', fer);
  assert.equal(a.meses[1].atingiuMeta, null); assert.equal(a.mesesEncerrados, 3); assert.equal(a.mesesAvaliados, 2);
  assert.equal(a.total.capacidade, 1728 - 144);
});
test('ano futuro com férias cadastradas funciona e não tem meses encerrados', () => {
  const a = resumoAno([], 2030, HOJE, [F('2030-07-01', '2030-07-31')]);
  assert.equal(a.mesesAvaliados, 0); assert.equal(a.ocupMesesEncerrados, null); assert.equal(a.meses[6].semCapacidade, true); assert.equal(a.total.capacidade, 1728 - 144);
});
test('próximas férias: a primeira que ainda não terminou', () => {
  const fer = [F('2027-01-05', '2027-01-09', 'a'), F('2027-09-01', '2027-09-10', 'c'), F('2027-07-01', '2027-07-10', 'b')];
  assert.equal(proximasFerias(fer, '2027-06-15').id, 'b2027-07-01');
  assert.equal(proximasFerias(fer, '2027-12-01'), null);
  assert.equal(proximasFerias(fer, '2027-07-05').data_inicio, '2027-07-01'); // em andamento ainda conta
});
test('20) textos dos relatórios mensal e anual citam férias e capacidade ajustada, sem NaN', () => {
  const fer = [F('2027-02-01', '2027-02-12')];
  const l = mk([{ id: 'v', dataISO: '2027-02-17', horasNoDia: 64 }]);
  const r = resumoMes(l, 2027, 2, '2027-02-20', fer), mods = porModalidade(l, '2027-02-01', '2027-02-28'), bm = bancoMensal(l, [], 2027, HOJE).meses[1];
  const m = resumoTextoMensal({ rotuloMes: 'fevereiro/2027', r, modalidades: mods, banco: bm }).join(' ');
  assert.match(m, /Férias: 10 de 20 dias úteis no mês\./); assert.ok(!/144h para|original|descontad/.test(m)); assert.match(m, /88,9%/);
  const a = resumoAno(l, 2027, '2027-04-10', fer);
  const t = resumoTextoAnual({ ano: 2027, a, modalidades: porModalidade(l, '2027-01-01', '2027-12-31'), banco: bancoMensal(l, [], 2027, HOJE) }).join(' ');
  assert.match(t, /Férias: 10 dias úteis no ano\./); assert.ok(!/original|descontad/.test(t)); assert.ok(!/NaN|undefined|Infinity/.test(m + t));
});
test('sem férias o texto mensal não menciona férias (relatório atual preservado)', () => {
  const l = mk([{ id: 'v', dataISO: '2027-02-17', horasNoDia: 64 }]);
  const r = resumoMes(l, 2027, 2, HOJE);
  assert.ok(!/férias/i.test(resumoTextoMensal({ rotuloMes: 'x', r, modalidades: porModalidade(l, '2027-02-01', '2027-02-28'), banco: bancoMensal(l, [], 2027, HOJE).meses[1] }).join(' ')));
});

// ---------- previsão de banco de horas (coluna "Planejadas") ----------
import { bancoPrevistoPorDia, bancoPrevistoNoPeriodo } from '../js/meu-dashboard.js';
const assB = (id, visitas, plan, extra = {}) => ({ id, owner_id: EU, programa: 'BP', nome: 'N' + id, cliente_nome: 'C' + id, ativo: true, ...extra, data: { visitas, visitasPlanejadas: plan } });
const mkB = (assessorias, hoje = '2027-06-15') => montarAtendimentos({ userId: EU, hoje, assessorias });

test('banco previsto: deslocamento planejado futuro, agrupado por mês, sem tocar o saldo', () => {
  const l = mkB([assB('1', [], [{ id: 'p1', dataISO: '2027-07-05', horas: 8, deslocamentoHoras: 1.5 }, { id: 'p2', dataISO: '2027-07-20', horas: 8, deslocamentoHoras: 2 }, { id: 'p3', dataISO: '2027-08-03', horas: 8 }])]);
  const b = bancoMensal(l, [], 2027, '2027-06-15');
  assert.equal(b.meses[6].planejado, 3.5); assert.equal(b.meses[7].planejado, 0); assert.equal(b.planejado, 3.5);
  assert.equal(b.meses[6].gerado, 0); assert.equal(b.meses[6].saldo, 0); assert.equal(b.gerado, 0); assert.equal(b.pendente, 0);
});
test('limite de 2h/dia vale para o CONJUNTO das assessorias do dia (não por assessoria)', () => {
  const l = mkB([assB('1', [], [{ id: 'a', dataISO: '2027-07-05', horas: 4, deslocamentoHoras: 1.5 }]), assB('2', [], [{ id: 'b', dataISO: '2027-07-05', horas: 4, deslocamentoHoras: 1.5 }]), assB('3', [], [{ id: 'c', dataISO: '2027-07-06', horas: 4, deslocamentoHoras: 3 }])]);
  const d = bancoPrevistoPorDia(l, '2027-07-01', '2027-07-31');
  assert.deepEqual(d.map(({ dataISO, total, previsto }) => ({ dataISO, total, previsto })), [{ dataISO: '2027-07-05', total: 3, previsto: 2 }, { dataISO: '2027-07-06', total: 3, previsto: 2 }]);
  assert.equal(bancoPrevistoNoPeriodo(l, '2027-07-01', '2027-07-31'), 4);
});
test('abaixo do limite o previsto é o próprio total do dia', () => {
  const l = mkB([assB('1', [], [{ id: 'a', dataISO: '2027-07-05', horas: 4, deslocamentoHoras: 0.5 }]), assB('2', [], [{ id: 'b', dataISO: '2027-07-05', horas: 4, deslocamentoHoras: 1 }])]);
  assert.equal(bancoPrevistoNoPeriodo(l, '2027-07-01', '2027-07-31'), 1.5);
});
test('sem duplicidade: planejado que virou visita realizada sai da previsão e entra no gerado', () => {
  const l = mkB([assB('1', [{ id: 'v', dataISO: '2027-07-05', horasNoDia: 8, deslocamentoHoras: 1.5 }], [{ id: 'p', dataISO: '2027-07-05', horas: 8, deslocamentoHoras: 1.5 }, { id: 'q', dataISO: '2027-07-12', horas: 8, deslocamentoHoras: 1 }])], '2027-07-10');
  const b = bancoMensal(l, [], 2027, '2027-07-10');
  assert.equal(b.meses[6].gerado, 1.5); assert.equal(b.meses[6].planejado, 1); // só 12/07 é previsão
});
test('não prevê: atrasado (data passada sem registro), assessoria arquivada, treinamento, diagnóstico', () => {
  const l = montarAtendimentos({ userId: EU, hoje: '2027-07-10', assessorias: [
    assB('1', [], [{ id: 'a', dataISO: '2027-07-01', horas: 8, deslocamentoHoras: 2 }]),
    assB('2', [], [{ id: 'b', dataISO: '2027-07-20', horas: 8, deslocamentoHoras: 2 }], { ativo: false })],
    aulas: [{ id: 'au', treinamento_id: 't', data_iso: '2027-07-21', instrutor_id: EU, realizada: false, horas_planejadas: 8, deslocamento_planejado: 2 }],
    treinamentos: [{ id: 't', nome: 'T', empresa_nome: 'E', status: 'planejado' }] });
  assert.equal(bancoPrevistoNoPeriodo(l, '2027-07-01', '2027-07-31'), 0);
});
test('não prevê deslocamento de outro consultor (participantes)', () => {
  const outro = assB('1', [], [{ id: 'p', dataISO: '2027-07-20', horas: 8, deslocamentoHoras: 2, participantes: [{ consultorId: 'u-outro', nome: 'O', horas: 8 }] }], { owner_id: 'u-outro' });
  assert.equal(bancoPrevistoNoPeriodo(mkB([outro]), '2027-07-01', '2027-07-31'), 0);
});
test('meses sem registros e ano com planejamento futuro', () => {
  const b = bancoMensal(mkB([assB('1', [], [{ id: 'p', dataISO: '2028-02-10', horas: 8, deslocamentoHoras: 2 }])]), [], 2028, '2027-06-15');
  assert.equal(b.meses.length, 12); assert.equal(b.meses[1].planejado, 2); assert.equal(b.meses.filter(m => m.planejado > 0).length, 1); assert.equal(b.planejado, 2);
  const vazio = bancoMensal([], [], 2027, '2027-06-15'); assert.ok(vazio.meses.every(m => m.planejado === 0)); assert.equal(vazio.planejado, 0);
});
