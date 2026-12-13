-- Verificação pós-migration de compensações planejadas (SOMENTE LEITURA).
-- Cada linha deve voltar com ok = true (8 linhas).

select 'coluna status (text, not null, default REALIZADA)' as verificacao,
       exists (select 1 from information_schema.columns where table_schema='public' and table_name='compensacoes'
               and column_name='status' and data_type='text' and is_nullable='NO' and column_default like '%REALIZADA%') as ok
union all
select 'coluna confirmada_em (timestamptz, nula)',
       exists (select 1 from information_schema.columns where table_schema='public' and table_name='compensacoes'
               and column_name='confirmada_em' and data_type='timestamp with time zone' and is_nullable='YES')
union all
select 'constraints novas (status, horas > 0) e originais (pk, fk, unique)',
       (select count(*) from pg_constraint where conrelid='public.compensacoes'::regclass
          and conname in ('compensacoes_status_chk','compensacoes_horas_pos_chk','compensacoes_pkey','compensacoes_owner_id_fkey','compensacoes_owner_id_data_iso_key')) = 5
union all
select 'nenhuma linha fora de PLANEJADA/REALIZADA',
       not exists (select 1 from public.compensacoes where status not in ('PLANEJADA','REALIZADA'))
union all
select 'coerência: PLANEJADA nunca tem confirmada_em; REALIZADA confirmada tem',
       not exists (select 1 from public.compensacoes where status = 'PLANEJADA' and confirmada_em is not null)
union all
select 'trigger de integridade (1) e RLS ligada com as 2 policies originais',
       (select count(*) from pg_trigger where tgrelid='public.compensacoes'::regclass and not tgisinternal) = 1
       and (select relrowsecurity from pg_class where oid='public.compensacoes'::regclass)
       and (select count(*) from pg_policies where schemaname='public' and tablename='compensacoes') = 2
union all
select 'função de trigger sem EXECUTE para anon/authenticated',
       not has_function_privilege('anon', 'public.compensacoes_antes_gravar()', 'execute')
       and not has_function_privilege('authenticated', 'public.compensacoes_antes_gravar()', 'execute')
union all
select 'policies não expõem dados a anon (auth.uid() nulo): todas filtram por owner_id ou is_gestor()',
       not exists (select 1 from pg_policies where schemaname='public' and tablename='compensacoes'
                   and coalesce(qual,'') not like '%owner_id%' and coalesce(qual,'') not like '%is_gestor%');
