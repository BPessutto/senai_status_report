// Teste do SQL de indisponibilidades (férias) em Postgres REAL em memória
// (PGlite) — NÃO é o Supabase: auth.uid()/papéis são stubs; as default privileges
// do Supabase (EXECUTE/ALL para anon e authenticated) são simuladas de propósito.
// Dependência de desenvolvimento (não faz parte do app):  npm i @electric-sql/pglite
// Rodar: node tests/indisponibilidades_sql.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
const db = new PGlite();
const sql = fs.readFileSync(new URL('../supabase/migrations/2026-12-13_indisponibilidades.sql', import.meta.url), 'utf8');
const ver = fs.readFileSync(new URL('../supabase/migrations/2026-12-13_indisponibilidades_verificacao.sql', import.meta.url), 'utf8');
await db.exec(`
create role anon nologin; create role authenticated nologin;
create schema auth; create table auth.users(id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
grant usage on schema public, auth to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;`);
const A = '00000000-0000-0000-0000-00000000000a', B = '00000000-0000-0000-0000-00000000000b';
await db.exec(`insert into auth.users values ('${A}','a@x'),('${B}','b@x');`);
await db.exec(sql); await db.exec(sql); // idempotência
let ok = 0, bad = 0;
const expect = (n, c) => { if (c) { console.log('ok  ', n); ok++; } else { console.log('FALHOU', n); bad++; } };
const expectErr = async (n, fn, re) => { try { await fn(); console.log('FALHOU (esperava erro):', n); bad++; } catch (e) { if (!re || re.test(e.message)) { console.log('ok  ', n, '→', e.message.slice(0, 80)); ok++; } else { console.log('FALHOU msg:', n, e.message); bad++; } } };
const as = async (u, f) => { await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${u}',false);`); try { return await f(); } finally { await db.exec('reset role'); } };
const q = (s, p) => db.query(s, p);
const ins = (u, i, f, extra = '') => q(`insert into indisponibilidades(usuario_id,tipo,data_inicio,data_fim${extra ? ',observacao' : ''}) values ('${u}','FERIAS','${i}','${f}'${extra ? `,'${extra}'` : ''}) returning id`);

// verificação pós-migration: 8/8
const v = (await q(ver)).rows; expect(`script de verificação: ${v.length} linhas, todas true`, v.length === 8 && v.every(r => r.ok === true));
v.filter(r => !r.ok).forEach(r => console.log('   ✗', r.verificacao));

let idA;
await as(A, async () => {
  idA = (await ins(A, '2027-01-05', '2027-01-15', 'recesso')).rows[0].id; expect('A cadastra férias', !!idA);
  const r = (await q('select criado_em, atualizado_em from indisponibilidades where id=$1', [idA])).rows[0]; expect('timestamps preenchidos', !!r.criado_em && !!r.atualizado_em);
  expect('data_fim igual à inicial (1 dia) é válida', (await ins(A, '2027-03-01', '2027-03-01')).rows.length === 1);
  expect('períodos separados no mesmo mês', (await ins(A, '2027-01-20', '2027-01-24')).rows.length === 1);
  expect('atravessa mês e ano', (await ins(A, '2027-12-20', '2028-01-10')).rows.length === 1);
  await expectErr('data_fim < data_inicio', () => ins(A, '2027-05-10', '2027-05-01'), /check/);
  await expectErr('tipo inválido', () => q(`insert into indisponibilidades(usuario_id,tipo,data_inicio,data_fim) values ('${A}','LICENCA','2027-06-01','2027-06-02')`), /check/);
  await expectErr('observação > 500 caracteres', () => ins(A, '2027-06-01', '2027-06-02', 'x'.repeat(501)), /check/);
  await expectErr('data inicial obrigatória', () => q(`insert into indisponibilidades(usuario_id,tipo,data_fim) values ('${A}','FERIAS','2027-06-02')`), /null/);
  // sobreposição (todas as formas)
  await expectErr('sobreposição parcial (início dentro)', () => ins(A, '2027-01-10', '2027-01-18'), /sobrep/);
  await expectErr('sobreposição parcial (fim dentro)', () => ins(A, '2027-01-01', '2027-01-05'), /sobrep/);
  await expectErr('contido em outro', () => ins(A, '2027-01-07', '2027-01-08'), /sobrep/);
  await expectErr('contém outro', () => ins(A, '2026-12-30', '2027-01-30'), /sobrep/);
  await expectErr('tocando só no último dia (inclusivo)', () => ins(A, '2027-01-15', '2027-01-16'), /sobrep/);
  expect('dia seguinte NÃO sobrepõe', (await ins(A, '2027-01-16', '2027-01-17')).rows.length === 1);
  // editar: sobreposição ao editar e edição legítima
  await expectErr('editar para sobrepor outro período', () => q(`update indisponibilidades set data_fim='2027-01-21' where id=$1`, [idA]), /sobrep/);
  expect('editar o próprio período (mesmo intervalo, só obs) não conflita consigo', (await q(`update indisponibilidades set observacao='novo' where id=$1`, [idA])).affectedRows === 1);
  expect('editar para intervalo livre', (await q(`update indisponibilidades set data_fim='2027-01-14' where id=$1`, [idA])).affectedRows === 1);
  await expectErr('dono não pode ser alterado', () => q(`update indisponibilidades set usuario_id='${B}' where id=$1`, [idA]), /dono|row-level/);
  expect('A vê só os próprios (5 períodos)', (await q('select * from indisponibilidades')).rows.length === 5);
});
await as(B, async () => {
  expect('B não vê nada de A', (await q('select * from indisponibilidades')).rows.length === 0);
  expect('B pode ter o MESMO período que A (sobreposição é por usuário)', (await ins(B, '2027-01-05', '2027-01-15')).rows.length === 1);
  await expectErr('B não insere em nome de A', () => ins(A, '2028-05-01', '2028-05-02'), /row-level/);
  expect('B não edita período de A', (await q(`update indisponibilidades set observacao='hack' where id=$1`, [idA])).affectedRows === 0);
  expect('B não exclui período de A', (await q(`delete from indisponibilidades where id=$1`, [idA])).affectedRows === 0);
  await expectErr('B não "rouba" a propriedade de uma linha própria para A', () => q(`update indisponibilidades set usuario_id='${A}' where usuario_id='${B}'`), /dono|row-level/);
});
await as(A, async () => {
  const antes = (await q('select count(*)::int n from indisponibilidades')).rows[0].n;
  expect('A exclui o próprio período', (await q(`delete from indisponibilidades where id=$1`, [idA])).affectedRows === 1);
  expect('exclusão remove só o período', (await q('select count(*)::int n from indisponibilidades')).rows[0].n === antes - 1);
  expect('período liberado pode ser recadastrado', (await ins(A, '2027-01-05', '2027-01-15')).rows.length === 1);
});
// anon: nenhum acesso à tabela, nem às funções
await db.exec(`set role anon`);
await expectErr('anon não lê a tabela', () => q('select * from indisponibilidades'), /permission denied/);
await expectErr('anon não insere', () => ins(A, '2029-01-01', '2029-01-02'), /permission denied/);
await db.exec('reset role');
// função de trigger não é chamável
await db.exec(`set role authenticated`); await expectErr('authenticated não chama a função de trigger', () => q('select public.indisponibilidades_antes_gravar()'), /permission denied/); await db.exec('reset role');
// SQL Editor (bypass de RLS) continua protegido por trigger
await expectErr('bypass de RLS: sobreposição também bloqueada pelo trigger', () => ins(A, '2027-01-06', '2027-01-07'), /sobrep/);
// verificação continua 8/8 depois dos testes
expect('verificação segue 8/8', (await q(ver)).rows.every(r => r.ok));
console.log(`\n${ok} ok, ${bad} falhas`); process.exit(bad ? 1 : 0);
