-- Verificação pós-migration de indisponibilidades (SOMENTE LEITURA: nenhum
-- insert/update/delete). Cada linha deve voltar com ok = true (8 linhas).

select 'tabela existe' as verificacao,
       exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'indisponibilidades') as ok
union all
select 'RLS ligada',
       (select relrowsecurity from pg_class where oid = 'public.indisponibilidades'::regclass)
union all
select 'exatamente 4 policies, todas só para authenticated',
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'indisponibilidades') = 4
       and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'indisponibilidades'
                       and roles <> '{authenticated}'::name[])
union all
select 'constraints (tipo, período, observação, FK, PK)',
       (select count(*) from pg_constraint where conrelid = 'public.indisponibilidades'::regclass
          and conname in ('indisponibilidades_tipo_chk','indisponibilidades_periodo_chk','indisponibilidades_obs_chk')) = 3
       and exists (select 1 from pg_constraint where conrelid = 'public.indisponibilidades'::regclass and contype = 'f')
       and exists (select 1 from pg_constraint where conrelid = 'public.indisponibilidades'::regclass and contype = 'p')
union all
select 'trigger de integridade (sobreposição / dono imutável)',
       (select count(*) from pg_trigger where tgrelid = 'public.indisponibilidades'::regclass and not tgisinternal) = 1
union all
select 'anon sem nenhum privilégio na tabela',
       not has_table_privilege('anon', 'public.indisponibilidades', 'select')
       and not has_table_privilege('anon', 'public.indisponibilidades', 'insert')
       and not has_table_privilege('anon', 'public.indisponibilidades', 'update')
       and not has_table_privilege('anon', 'public.indisponibilidades', 'delete')
union all
select 'authenticated com select/insert/update/delete',
       has_table_privilege('authenticated', 'public.indisponibilidades', 'select')
       and has_table_privilege('authenticated', 'public.indisponibilidades', 'insert')
       and has_table_privilege('authenticated', 'public.indisponibilidades', 'update')
       and has_table_privilege('authenticated', 'public.indisponibilidades', 'delete')
union all
select 'função de trigger sem EXECUTE para anon/authenticated',
       not has_function_privilege('anon', 'public.indisponibilidades_antes_gravar()', 'execute')
       and not has_function_privilege('authenticated', 'public.indisponibilidades_antes_gravar()', 'execute');
