-- Hotfix (2026-12-13): permissões EXECUTE das funções do módulo de Treinamentos.
--
-- Contexto: a migration 2026-12-13_treinamentos.sql já foi aplicada em
-- produção com "revoke ... from public", que no Supabase NÃO remove o grant
-- explícito de anon (default privileges do projeto). Este hotfix fecha isso.
-- Só REVOKE em funções do próprio módulo: não altera tabelas, dados, policies
-- nem funções antigas (has_collaborator_access, list_consultores, is_gestor,
-- is_assessoria_owner...). Idempotente. As migrations/schema novos já trazem
-- estas mesmas linhas (instalações novas não precisam deste arquivo).

begin;

-- Funções auxiliares das policies: só usuário autenticado as usa.
revoke execute on function public.is_treinamento_owner(uuid) from anon;
revoke execute on function public.is_treinamento_instrutor(uuid) from anon;

-- Funções de trigger: ninguém as chama diretamente; o trigger dispara sem
-- checar EXECUTE do invocador.
revoke execute on function public.treinamentos_antes_gravar() from public, anon, authenticated;
revoke execute on function public.treinamento_instrutores_antes_inserir() from public, anon, authenticated;
revoke execute on function public.treinamento_instrutores_antes_remover() from public, anon, authenticated;
revoke execute on function public.treinamento_aulas_antes_gravar() from public, anon, authenticated;
revoke execute on function public.treinamento_aulas_antes_apagar() from public, anon, authenticated;

commit;
