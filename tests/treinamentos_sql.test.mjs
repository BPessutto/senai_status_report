// Teste do SQL de Treinamentos em Postgres REAL em memória (PGlite) — NÃO é o
// Supabase: auth.uid()/papéis/profiles são simulados por stubs. Valida RLS por
// papel, triggers, checks e idempotência da migration.
// Dependência de desenvolvimento (não faz parte do app):  npm i @electric-sql/pglite
// Rodar: node tests/treinamentos_sql.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
const db = new PGlite();
const sql = fs.readFileSync(new URL('../supabase/migrations/2026-12-13_treinamentos.sql', import.meta.url),'utf8');
await db.exec(`
create role anon nologin; create role authenticated nologin;
create schema auth;
create table auth.users(id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create table public.profiles(id uuid primary key references auth.users(id) on delete cascade, email text, nome text, role text not null default 'consultor');
create function public.is_gestor() returns boolean language sql security definer stable as $$ select exists(select 1 from public.profiles where id=auth.uid() and role='gestor') $$;
create function public.set_updated_at() returns trigger language plpgsql as $$ begin new.updated_at=now(); return new; end $$;
grant usage on schema public, auth to authenticated;
`);
const A='00000000-0000-0000-0000-00000000000a', B='00000000-0000-0000-0000-00000000000b', C='00000000-0000-0000-0000-00000000000c', G='00000000-0000-0000-0000-0000000000f0';
await db.exec(`insert into auth.users values ('${A}','a@x'),('${B}','b@x'),('${C}','c@x'),('${G}','g@x');
insert into public.profiles values ('${A}','a@x','Ana A','consultor'),('${B}','b@x','Beto B','consultor'),('${C}','c@x','Caio C','consultor'),('${G}','g@x','Gabi G','gestor');`);
// Default privileges do Supabase: funções novas em public já nascem com EXECUTE explícito
// para anon/authenticated (é isso que faz "revoke ... from public" não bastar).
await db.exec(`alter default privileges in schema public grant execute on functions to anon, authenticated;`);
await db.exec(sql);
await db.exec(sql); // idempotência
await db.exec(`grant select,insert,update,delete on all tables in schema public to authenticated;`);
let ok=0, bad=0;
const as = async (u, f)=>{ await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${u}',false);`); try{ return await f(); } finally { await db.exec('reset role'); } };
const q = (s,p)=>db.query(s,p);
const expectErr = async (name, fn, re)=>{ try{ await fn(); console.log('FALHOU (esperava erro):',name); bad++; }catch(e){ if(!re||re.test(e.message)){console.log('ok  ',name,'→',e.message.slice(0,70)); ok++;} else {console.log('FALHOU msg:',name,e.message); bad++;} } };
const expect = (name,c)=>{ if(c){console.log('ok  ',name);ok++;}else{console.log('FALHOU',name);bad++;} };

let tid;
await as(A, async()=>{ const r=await q(`insert into treinamentos(owner_id,empresa_nome,nome,carga_horaria) values ('${A}','Acme','Lean',16) returning id,status`); tid=r.rows[0].id; expect('A cria treinamento (status planejado)', r.rows[0].status==='planejado'); expect('responsavel_nome snapshot', (await q('select responsavel_nome from treinamentos')).rows[0].responsavel_nome==='Ana A'); });
await as(B, async()=>{ expectErr; await expectErr('B não insere como A',()=>q(`insert into treinamentos(owner_id,empresa_nome,nome,carga_horaria) values ('${A}','X','Y',1)`),/row-level security/); expect('B não vê treinamento de A',(await q('select * from treinamentos')).rows.length===0); });
await as(A, async()=>{
  await expectErr('carga <= 0',()=>q(`insert into treinamentos(owner_id,empresa_nome,nome,carga_horaria) values ('${A}','X','Y',0)`),/check/);
  await expectErr('data_fim < inicio',()=>q(`insert into treinamentos(owner_id,empresa_nome,nome,carga_horaria,data_inicio,data_fim) values ('${A}','X','Y',1,'2027-02-10','2027-02-01')`),/check/);
  await expectErr('responsável não vira adicional',()=>q(`insert into treinamento_instrutores(treinamento_id,instrutor_id) values ('${tid}','${A}')`),/responsável/);
  await q(`insert into treinamento_instrutores(treinamento_id,instrutor_id) values ('${tid}','${B}')`);
  const r=await q(`select instrutor_nome from treinamento_instrutores`); expect('nome snapshot vem do perfil', r.rows[0].instrutor_nome==='Beto B');
  await expectErr('vínculo duplicado',()=>q(`insert into treinamento_instrutores(treinamento_id,instrutor_id) values ('${tid}','${B}')`),/duplicate|unique/);
  await expectErr('instrutor fora da equipe não recebe aula',()=>q(`insert into treinamento_aulas(treinamento_id,data_iso,instrutor_id,horas_planejadas) values ('${tid}','2027-02-08','${C}',8)`),/equipe/);
  await q(`insert into treinamento_aulas(treinamento_id,data_iso,instrutor_id,horas_planejadas,deslocamento_planejado) values ('${tid}','2027-02-08','${A}',8,1),('${tid}','2027-02-08','${B}',8,0)`);
  await expectErr('alocação duplicada',()=>q(`insert into treinamento_aulas(treinamento_id,data_iso,instrutor_id,horas_planejadas) values ('${tid}','2027-02-08','${A}',4)`),/duplicate|unique/);
  await expectErr('deslocamento > 2',()=>q(`insert into treinamento_aulas(treinamento_id,data_iso,instrutor_id,horas_planejadas,deslocamento_planejado) values ('${tid}','2027-02-09','${A}',4,3)`),/check/);
  await expectErr('remover instrutor com aula pendente',()=>q(`delete from treinamento_instrutores where instrutor_id='${B}'`),/pendentes/);
});
await as(B, async()=>{
  expect('B (vinculado) vê o treinamento',(await q('select * from treinamentos')).rows.length===1);
  expect('B vê as aulas',(await q('select * from treinamento_aulas')).rows.length===2);
  const u=await q(`update treinamento_aulas set realizada=true, horas_realizadas=8 where instrutor_id='${B}'`); expect('B não consegue realizar (0 linhas)', u.affectedRows===0);
  const u2=await q(`update treinamentos set nome='hack'`); expect('B não edita treinamento', u2.affectedRows===0);
  await expectErr('B não adiciona instrutor',()=>q(`insert into treinamento_instrutores(treinamento_id,instrutor_id) values ('${tid}','${C}')`),/row-level security/);
  const d=await q(`delete from treinamento_aulas`); expect('B não apaga aulas', d.affectedRows===0);
});
await as(C, async()=>{ expect('C (sem vínculo) não vê nada',(await q('select * from treinamentos')).rows.length===0 && (await q('select * from treinamento_aulas')).rows.length===0 && (await q('select * from treinamento_instrutores')).rows.length===0); });
await as(G, async()=>{ expect('gestor lê tudo',(await q('select * from treinamentos')).rows.length===1 && (await q('select * from treinamento_aulas')).rows.length===2);
  expect('gestor não edita',(await q(`update treinamentos set nome='x'`)).affectedRows===0);
  await expectErr('gestor não insere',()=>q(`insert into treinamentos(owner_id,empresa_nome,nome,carga_horaria) values ('${A}','X','Y',1)`),/row-level security/); });
await as(A, async()=>{
  // realiza só a aula de B (A registra pelo outro)
  await q(`update treinamento_aulas set realizada=true, horas_realizadas=7.5, deslocamento_realizado=1 where instrutor_id='${B}'`);
  const r=await q(`select instrutor_id,realizada,horas_realizadas,realizada_em is not null as em from treinamento_aulas order by instrutor_id`);
  expect('realização de B não toca a de A', r.rows[0].realizada===false && r.rows[1].realizada===true && r.rows[1].em);
  await expectErr('realizada sem horas (check)',()=>q(`update treinamento_aulas set realizada=true where instrutor_id='${A}'`),/check/);
  await expectErr('desfazer realização',()=>q(`update treinamento_aulas set realizada=false, horas_realizadas=null, deslocamento_realizado=null where instrutor_id='${B}'`),/já realizada/);
  await expectErr('mover aula realizada',()=>q(`update treinamento_aulas set data_iso='2027-03-01' where instrutor_id='${B}'`),/já realizada/);
  expect('não apaga aula realizada',(await q(`delete from treinamento_aulas where instrutor_id='${B}'`)).affectedRows===0);
  expect('apaga aula planejada',(await q(`delete from treinamento_aulas where instrutor_id='${A}'`)).affectedRows===1);
  await q(`delete from treinamento_instrutores where instrutor_id='${B}'`);
  expect('remove instrutor sem pendências; aula realizada preservada',(await q(`select * from treinamento_aulas where instrutor_nome='Beto B' and realizada`)).rows.length===1);
  await q(`update treinamentos set status='concluido' where id='${tid}'`);
  expect('concluido_em preenchido', (await q(`select concluido_em from treinamentos`)).rows[0].concluido_em!==null);
  await q(`update treinamentos set status='em_andamento' where id='${tid}'`);
  expect('concluido_em limpo ao reabrir', (await q(`select concluido_em from treinamentos`)).rows[0].concluido_em===null);
  expect('sem policy de delete em treinamentos',(await q(`delete from treinamentos`)).affectedRows===0);
});
// ---- integridade e preservação de histórico (superuser = quem ignora RLS, ex.: SQL Editor) ----
const D='00000000-0000-0000-0000-0000000000d1', E='00000000-0000-0000-0000-0000000000e1';
await db.exec(`insert into auth.users values ('${D}','d@x'),('${E}','e@x'); insert into profiles values ('${D}','d@x','Dani D','consultor'),('${E}','e@x','Edu E','consultor');`);
await as(A, async()=>{ await q(`insert into treinamento_instrutores(treinamento_id,instrutor_id) values ('${tid}','${D}')`);
  await q(`insert into treinamento_aulas(treinamento_id,data_iso,instrutor_id,horas_planejadas) values ('${tid}','2027-02-20','${D}',4)`); });
await expectErr('apagar conta do RESPONSÁVEL é recusado (RESTRICT)',()=>q(`delete from auth.users where id='${A}'`),/foreign key|violates/);
await expectErr('apagar conta de instrutor vinculado é recusado',()=>q(`delete from auth.users where id='${D}'`),/foreign key|violates/);
expect('treinamento, vínculos e aulas intactos após tentativas', (await q('select count(*)::int n from treinamentos')).rows[0].n===1 && (await q('select count(*)::int n from treinamento_aulas')).rows[0].n>=2);
await expectErr('apagar o treinamento (superuser) é recusado enquanto houver histórico',()=>q(`delete from treinamentos where id='${tid}'`),/foreign key|violates/);
await expectErr('apagar aula REALIZADA (superuser) é recusado pelo trigger',()=>q(`delete from treinamento_aulas where realizada`),/já realizada/);
expect('conta sem nenhum vínculo/aula pode ser apagada', (await q(`delete from auth.users where id='${E}' returning id`)).rows.length===1);
// instrutor removido da equipe, mas com aula realizada: conta continua protegida
await as(A, async()=>{ await q(`delete from treinamento_aulas where instrutor_id='${D}' and not realizada`); });
await as(A, async()=>{ await q(`insert into treinamento_aulas(treinamento_id,data_iso,instrutor_id,horas_planejadas) values ('${tid}','2027-02-21','${D}',4)`);
  await q(`update treinamento_aulas set realizada=true,horas_realizadas=4,deslocamento_realizado=0 where instrutor_id='${D}'`);
  await q(`delete from treinamento_instrutores where instrutor_id='${D}'`); });
await expectErr('instrutor removido da equipe com aula realizada: conta ainda protegida',()=>q(`delete from auth.users where id='${D}'`),/foreign key|violates/);
expect('aula realizada do instrutor removido preservada com nome', (await q(`select instrutor_nome from treinamento_aulas where instrutor_id='${D}' and realizada`)).rows[0].instrutor_nome==='Dani D');

// ---- aula realizada é imutável ----
const real = (await q(`select id from treinamento_aulas where instrutor_id='${D}' and realizada`)).rows[0].id;
await as(A, async()=>{
  for (const [nome, set] of [
    ['horas realizadas', `horas_realizadas=9`], ['deslocamento realizado', `deslocamento_realizado=1`],
    ['horas planejadas da aula realizada', `horas_planejadas=6`], ['deslocamento planejado da aula realizada', `deslocamento_planejado=1`],
    ['data da aula realizada', `data_iso='2027-03-01'`], ['carimbo realizada_em', `realizada_em='2020-01-01'`],
    ['desfazer realização', `realizada=false, horas_realizadas=null, deslocamento_realizado=null`],
  ]) await expectErr('aula realizada imutável: '+nome,()=>q(`update treinamento_aulas set ${set} where id='${real}'`),/imutável|já realizada/);
});
await expectErr('aula realizada imutável também para superuser',()=>q(`update treinamento_aulas set horas_realizadas=9 where id='${real}'`),/imutável/);
// realizar: carimbo é do servidor (não aceita data forjada)
await as(A, async()=>{
  await q(`insert into treinamento_aulas(treinamento_id,data_iso,instrutor_id,horas_planejadas) values ('${tid}','2027-02-25','${A}',2)`);
  await q(`update treinamento_aulas set realizada=true, horas_realizadas=2, deslocamento_realizado=0, realizada_em='2001-01-01' where data_iso='2027-02-25'`);
  const r=await q(`select realizada_em > now() - interval '1 minute' as recente from treinamento_aulas where data_iso='2027-02-25'`);
  expect('realizada_em é carimbado pelo servidor (ignora valor enviado)', r.rows[0].recente===true);
});

// ---- transferência entre treinamentos e de propriedade ----
let tid2; await as(A, async()=>{ tid2=(await q(`insert into treinamentos(owner_id,empresa_nome,nome,carga_horaria) values ('${A}','Beta','Outro',8) returning id`)).rows[0].id;
  await q(`insert into treinamento_aulas(treinamento_id,data_iso,instrutor_id,horas_planejadas) values ('${tid}','2027-04-01','${A}',2)`); });
await as(A, async()=>{
  await expectErr('transferir aula PLANEJADA para outro treinamento',()=>q(`update treinamento_aulas set treinamento_id='${tid2}' where data_iso='2027-04-01'`),/transferida/);
  await expectErr('transferir aula REALIZADA para outro treinamento',()=>q(`update treinamento_aulas set treinamento_id='${tid2}' where id='${real}'`),/transferida|imutável/);
  expect('planejada continua no treinamento original', (await q(`select treinamento_id from treinamento_aulas where data_iso='2027-04-01'`)).rows[0].treinamento_id===tid);
  await q(`delete from treinamento_aulas where data_iso='2027-04-01'`);
  await q(`insert into treinamento_aulas(treinamento_id,data_iso,instrutor_id,horas_planejadas) values ('${tid2}','2027-04-01','${A}',2)`);
  expect('fluxo correto: remover a planejada e criar no treinamento certo', (await q(`select count(*)::int n from treinamento_aulas where treinamento_id='${tid2}'`)).rows[0].n===1);
  await expectErr('responsável não transfere a propriedade (RLS/trigger)',()=>q(`update treinamentos set owner_id='${B}' where id='${tid}'`),/responsável não pode|row-level/);
});
await expectErr('propriedade imutável também para superuser',()=>q(`update treinamentos set owner_id='${B}' where id='${tid}'`),/responsável não pode/);
// permissões EXECUTE (com default privileges do Supabase simulados)
const fx=async(role,fn)=>(await q(`select has_function_privilege('${role}','public.${fn}','execute') ok`)).rows[0].ok;
for (const fn of ['is_treinamento_owner(uuid)','is_treinamento_instrutor(uuid)']) {
  expect('anon SEM EXECUTE em '+fn, !(await fx('anon',fn)));
  expect('authenticated COM EXECUTE em '+fn, await fx('authenticated',fn));
}
for (const fn of ['treinamentos_antes_gravar()','treinamento_instrutores_antes_inserir()','treinamento_instrutores_antes_remover()','treinamento_aulas_antes_gravar()','treinamento_aulas_antes_apagar()'])
  expect('trigger fn sem EXECUTE direto p/ anon e authenticated: '+fn, !(await fx('anon',fn)) && !(await fx('authenticated',fn)));
// anon não consegue nem chamar o helper
await db.exec(`set role anon`); await expectErr('anon chamando is_treinamento_owner é negado',()=>q(`select public.is_treinamento_owner('${tid}')`),/permission denied/); await db.exec('reset role');
// anon: tabela protegida (policy chama função sem EXECUTE -> negado)
// anon sem acesso às funções
const f=await q(`select has_function_privilege('anon','public.is_treinamento_owner(uuid)','execute') a, has_function_privilege('authenticated','public.is_treinamento_owner(uuid)','execute') b`); expect('EXECUTE: anon não, authenticated sim', !f.rows[0].a && f.rows[0].b);
console.log(`\n${ok} ok, ${bad} falhas`); process.exit(bad?1:0);
