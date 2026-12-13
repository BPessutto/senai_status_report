// Teste do SQL de compensações planejadas em Postgres REAL em memória (PGlite) — NÃO é o Supabase:
// papéis/auth.uid() são stubs e as default privileges do Supabase são simuladas de propósito.
// Dependência de desenvolvimento (fora do app):  npm i @electric-sql/pglite
// Rodar: node tests/compensacoes_planejadas_sql.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
const db = new PGlite();
const rd = (f) => fs.readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8');
const sql = rd('2026-12-14_compensacoes_planejadas.sql'), ver = rd('2026-12-14_compensacoes_planejadas_verificacao.sql');
const A = '00000000-0000-0000-0000-00000000000a', B = '00000000-0000-0000-0000-00000000000b', G = '00000000-0000-0000-0000-00000000000c';
// Estado ANTERIOR à migration: tabela e policies exatamente como em supabase/schema.sql + 2 linhas históricas.
await db.exec(`
create role anon nologin; create role authenticated nologin;
create schema auth; create table auth.users(id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
grant usage on schema public, auth to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
create table public.profiles(id uuid primary key, role text);
create function public.is_gestor() returns boolean language sql stable security definer as $$ select exists(select 1 from public.profiles where id = auth.uid() and role='gestor') $$;
insert into auth.users values ('${A}','a@x'),('${B}','b@x'),('${G}','g@x');
insert into public.profiles values ('${A}','consultor'),('${B}','consultor'),('${G}','gestor');
create table public.compensacoes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  data_iso date not null, horas numeric not null default 8, motivo text,
  created_at timestamptz not null default now(), unique (owner_id, data_iso));
create index compensacoes_owner_idx on public.compensacoes (owner_id);
alter table public.compensacoes enable row level security;
create policy "compensacoes: owner full access" on public.compensacoes for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "compensacoes: gestor full access" on public.compensacoes for all using (public.is_gestor()) with check (public.is_gestor());
insert into public.compensacoes(owner_id,data_iso,horas,motivo,created_at) values ('${A}','2026-11-20',8,'antiga','2026-11-01'),('${A}','2026-11-27',4,null,'2026-11-01'),('${B}','2026-11-20',8,null,'2026-11-01');`);
const antes = (await db.query('select id, owner_id, data_iso::text d, horas::text h, motivo from public.compensacoes order by id')).rows;
await db.exec(sql); await db.exec(sql); // idempotência
let ok = 0, bad = 0;
const expect = (n, c) => { if (c) { console.log('ok  ', n); ok++; } else { console.log('FALHOU', n); bad++; } };
const expectErr = async (n, fn, re) => { try { await fn(); console.log('FALHOU (esperava erro):', n); bad++; } catch (e) { if (!re || re.test(e.message)) { console.log('ok  ', n, '→', e.message.slice(0, 85)); ok++; } else { console.log('FALHOU msg:', n, e.message); bad++; } } };
const as = async (u, f) => { await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${u}',false);`); try { return await f(); } finally { await db.exec('reset role'); } };
const q = (s, p) => db.query(s, p);
const ins = (u, d, h, st, extra = '') => q(`insert into compensacoes(owner_id,data_iso,horas,status${extra ? ',motivo' : ''}) values ('${u}','${d}',${h},'${st}'${extra ? `,'${extra}'` : ''}) returning id`);

// 1) registros antigos intactos e REALIZADA
const depois = (await q('select id, owner_id, data_iso::text d, horas::text h, motivo, status, confirmada_em from public.compensacoes order by id')).rows;
expect('3 linhas antigas continuam existindo, mesmos id/dono/data/horas/motivo', depois.length === 3 && antes.every((a, i) => a.id === depois[i].id && a.owner_id === depois[i].owner_id && a.d === depois[i].d && a.h === depois[i].h && a.motivo === depois[i].motivo));
expect('todas as antigas viraram REALIZADA (sem confirmada_em inventada)', depois.every(r => r.status === 'REALIZADA' && r.confirmada_em === null));
const v = (await q(ver)).rows; expect(`verificação: ${v.length} linhas, todas true`, v.length === 8 && v.every(r => r.ok === true)); v.filter(r => !r.ok).forEach(r => console.log('   ✗', r.verificacao));

// 2) fluxo do consultor
let idP;
await as(A, async () => {
  expect('A vê as próprias 2 antigas', (await q('select 1 from compensacoes')).rows.length === 2);
  idP = (await ins(A, '2026-12-18', 4, 'PLANEJADA', 'Folga')).rows[0].id; expect('A cadastra PLANEJADA', !!idP);
  expect('insert sem status segue REALIZADA (fluxo antigo preservado)', (await q(`insert into compensacoes(owner_id,data_iso,horas) values ('${A}','2026-12-01',8) returning status`)).rows[0].status === 'REALIZADA');
  await expectErr('status inválido', () => ins(A, '2026-12-19', 2, 'CONFIRMADA'), /check/);
  await expectErr('horas zero', () => ins(A, '2026-12-19', 0, 'PLANEJADA'), /check/);
  await expectErr('horas negativas', () => ins(A, '2026-12-19', -1, 'PLANEJADA'), /check/);
  await expectErr('mesma data duas vezes (unique original)', () => ins(A, '2026-12-18', 2, 'PLANEJADA'), /unique|duplicate/);
  expect('editar PLANEJADA (horas e motivo)', (await q(`update compensacoes set horas=6, motivo='ajuste' where id=$1`, [idP])).affectedRows === 1);
  expect('editar PLANEJADA (mover de data)', (await q(`update compensacoes set data_iso='2026-12-22' where id=$1`, [idP])).affectedRows === 1);
  const c = (await q(`update compensacoes set status='REALIZADA' where id=$1 and status='PLANEJADA' returning status, confirmada_em`, [idP])).rows[0];
  expect('confirmar: mesma linha vira REALIZADA com confirmada_em', c.status === 'REALIZADA' && c.confirmada_em !== null);
  expect('confirmar de novo não altera nada (filtro status=PLANEJADA)', (await q(`update compensacoes set status='REALIZADA' where id=$1 and status='PLANEJADA'`, [idP])).affectedRows === 0);
  expect('sem duplicidade: continua 1 linha para a data', (await q(`select 1 from compensacoes where data_iso='2026-12-22'`)).rows.length === 1);
  await expectErr('REALIZADA não volta a PLANEJADA', () => q(`update compensacoes set status='PLANEJADA' where id=$1`, [idP]), /não volta/);
  await expectErr('REALIZADA não muda horas', () => q(`update compensacoes set horas=1 where id=$1`, [idP]), /não pode ter/);
  await expectErr('REALIZADA não muda data', () => q(`update compensacoes set data_iso='2026-12-23' where id=$1`, [idP]), /não pode ter/);
  await expectErr('REALIZADA antiga também protegida', () => q(`update compensacoes set horas=1 where data_iso='2026-11-20'`), /não pode ter/);
  expect('motivo da REALIZADA continua editável (regra existente: sem restrição)', (await q(`update compensacoes set motivo='x' where id=$1`, [idP])).affectedRows === 1);
  await expectErr('dono imutável', () => q(`update compensacoes set owner_id='${B}' where id=$1`, [idP]), /dono|row-level/);
  expect('REALIZADA ainda pode ser removida (fluxo "Remover compensação" preservado)', (await q(`delete from compensacoes where id=$1`, [idP])).affectedRows === 1);
  const idQ = (await ins(A, '2026-12-28', 2, 'PLANEJADA')).rows[0].id;
  expect('cancelar PLANEJADA = apagar a linha', (await q(`delete from compensacoes where id=$1 and status='PLANEJADA'`, [idQ])).affectedRows === 1);
});
// 3) isolamento entre usuários / gestor / anon
await as(A, async () => { await ins(A, '2026-12-30', 3, 'PLANEJADA'); });
await as(B, async () => {
  expect('B vê só a própria linha', (await q('select 1 from compensacoes')).rows.length === 1);
  await expectErr('B não insere em nome de A', () => ins(A, '2027-01-05', 2, 'PLANEJADA'), /row-level/);
  expect('B não edita nem confirma a de A', (await q(`update compensacoes set status='REALIZADA' where data_iso='2026-12-30'`)).affectedRows === 0);
  expect('B não apaga a de A', (await q(`delete from compensacoes where data_iso='2026-12-30'`)).affectedRows === 0);
});
await as(G, async () => { expect('gestor segue com acesso (policy original preservada)', (await q('select 1 from compensacoes')).rows.length >= 4); });
await db.exec("select set_config('request.jwt.claim.sub','',false); set role anon"); expect('anon não enxerga linhas (auth.uid() nulo)', (await q('select 1 from compensacoes')).rows.length === 0);
await expectErr('anon não insere', () => ins(A, '2027-02-01', 2, 'PLANEJADA'), /row-level|permission/); await db.exec('reset role');
await db.exec('set role authenticated'); await expectErr('authenticated não chama a função de trigger', () => q('select public.compensacoes_antes_gravar()'), /permission denied/); await db.exec('reset role');
await expectErr('bypass de RLS: trigger também protege (REALIZADA antiga, como superusuário)', () => q(`update compensacoes set status='PLANEJADA' where data_iso='2026-11-27'`), /não volta/);
const v2 = (await q(ver)).rows; expect('verificação segue 8/8', v2.every(r => r.ok)); v2.filter(r => !r.ok).forEach(r => console.log('   ✗', r.verificacao));
console.log(`\n${ok} ok, ${bad} falhas`); process.exit(bad ? 1 : 0);
