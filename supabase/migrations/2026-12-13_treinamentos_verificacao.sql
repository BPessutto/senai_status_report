-- Verificação pós-migration dos Treinamentos. Somente LEITURA (nenhum
-- insert/update/delete). Rode no SQL Editor depois da migration; cada linha
-- deve voltar com ok = true.

select 'tabelas existem' as verificacao,
       (select count(*) from information_schema.tables
         where table_schema = 'public'
           and table_name in ('treinamentos','treinamento_instrutores','treinamento_aulas')) = 3 as ok
union all
select 'RLS ligada nas 3 tabelas',
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public'
           and c.relname in ('treinamentos','treinamento_instrutores','treinamento_aulas')
           and c.relrowsecurity) = 3
union all
select 'policies criadas (esperado 16)',
       (select count(*) from pg_policies
         where schemaname = 'public'
           and tablename in ('treinamentos','treinamento_instrutores','treinamento_aulas')) = 16
union all
select 'nenhuma policy de DELETE em treinamentos',
       (select count(*) from pg_policies
         where schemaname = 'public' and tablename = 'treinamentos' and cmd = 'DELETE') = 0
union all
select 'triggers de integridade (esperado 4)',
       (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
         where not t.tgisinternal
           and c.relname in ('treinamentos','treinamento_instrutores','treinamento_aulas')) = 4
union all
select 'funções auxiliares sem EXECUTE para anon',
       not has_function_privilege('anon', 'public.is_treinamento_owner(uuid)', 'execute')
       and not has_function_privilege('anon', 'public.is_treinamento_instrutor(uuid)', 'execute')
union all
select 'funções auxiliares com EXECUTE para authenticated',
       has_function_privilege('authenticated', 'public.is_treinamento_owner(uuid)', 'execute')
       and has_function_privilege('authenticated', 'public.is_treinamento_instrutor(uuid)', 'execute')
union all
select 'índice único de alocação (treinamento+data+instrutor)',
       exists (select 1 from pg_indexes
                where schemaname = 'public' and indexname = 'treinamento_aulas_unica_idx');
