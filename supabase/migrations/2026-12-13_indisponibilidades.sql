-- Migration: indisponibilidades (férias) do consultor — 2026-12-13
--
-- ADITIVA: só cria 1 tabela, 2 funções de trigger, 2 triggers e 4 policies NOVAS.
-- Não altera, não apaga e não lê nenhuma tabela/função/policy existente.
-- Idempotente e numa transação: se algo falhar, nada fica pela metade.
--
-- Uso: reduzir a CAPACIDADE do Meu Dashboard (144h/mês) proporcionalmente aos
-- dias úteis de férias. Férias NÃO são horas trabalhadas e não mexem em horas
-- realizadas, planejadas, deslocamento, banco de horas nem compensações.
--
-- Pré-requisito: auth.users (Supabase Auth). Não usa nenhuma outra tabela do app.
-- Como verificar: supabase/migrations/2026-12-13_indisponibilidades_verificacao.sql
-- O mesmo bloco está incorporado ao final de supabase/schema.sql.

begin;

create table if not exists public.indisponibilidades (
  id uuid primary key default gen_random_uuid(),
  -- CASCADE como em compensacoes (dado de agenda do próprio usuário, não
  -- histórico de produção): apagar a conta apaga as férias dela.
  usuario_id uuid not null references auth.users(id) on delete cascade,
  tipo text not null default 'FERIAS',
  data_inicio date not null,
  data_fim date not null,
  observacao text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),

  -- Hoje só FERIAS; a estrutura aceita outros tipos no futuro (basta ampliar o check).
  constraint indisponibilidades_tipo_chk check (tipo in ('FERIAS')),
  -- data final inclusiva: pode ser igual à inicial (1 dia).
  constraint indisponibilidades_periodo_chk check (data_fim >= data_inicio),
  constraint indisponibilidades_obs_chk check (observacao is null or char_length(observacao) <= 500)
);

create index if not exists indisponibilidades_usuario_idx
  on public.indisponibilidades (usuario_id, data_inicio);

-- Acesso: só usuário autenticado (e ainda assim só às próprias linhas, via RLS).
-- No Supabase as default privileges dão tudo a anon; revogar explicitamente.
revoke all on table public.indisponibilidades from public;
revoke all on table public.indisponibilidades from anon;
grant select, insert, update, delete on table public.indisponibilidades to authenticated;

-- Integridade (vale também para quem ignora RLS, ex.: SQL Editor):
--  * dono nunca muda (sem transferência entre usuários);
--  * períodos do MESMO usuário não se sobrepõem (um dia nunca é descontado
--    duas vezes). O lock por usuário evita corrida entre duas gravações
--    simultâneas passarem juntas pela checagem.
create or replace function public.indisponibilidades_antes_gravar()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.usuario_id is distinct from old.usuario_id then
    raise exception 'O dono do período não pode ser alterado.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('indisponibilidades:' || new.usuario_id::text, 0));
  if exists (
    select 1 from public.indisponibilidades x
    where x.usuario_id = new.usuario_id
      and x.id is distinct from new.id
      and x.data_inicio <= new.data_fim
      and x.data_fim >= new.data_inicio
  ) then
    raise exception 'Este período se sobrepõe a outro já cadastrado (% a %).', new.data_inicio, new.data_fim;
  end if;
  new.atualizado_em = now();
  if tg_op = 'INSERT' then new.criado_em = now(); else new.criado_em = old.criado_em; end if;
  return new;
end;
$$;
revoke execute on function public.indisponibilidades_antes_gravar() from public, anon, authenticated;

drop trigger if exists indisponibilidades_antes_gravar_trg on public.indisponibilidades;
create trigger indisponibilidades_antes_gravar_trg
before insert or update on public.indisponibilidades
for each row execute function public.indisponibilidades_antes_gravar();

-- Row Level Security: cada usuário só enxerga e altera as PRÓPRIAS linhas.
-- Sem policy para gestor/apoio/anon: nenhum acesso a períodos de terceiros.
alter table public.indisponibilidades enable row level security;

drop policy if exists "indisponibilidades: owner select" on public.indisponibilidades;
create policy "indisponibilidades: owner select"
  on public.indisponibilidades for select to authenticated
  using (usuario_id = auth.uid());

drop policy if exists "indisponibilidades: owner insert" on public.indisponibilidades;
create policy "indisponibilidades: owner insert"
  on public.indisponibilidades for insert to authenticated
  with check (usuario_id = auth.uid());

drop policy if exists "indisponibilidades: owner update" on public.indisponibilidades;
create policy "indisponibilidades: owner update"
  on public.indisponibilidades for update to authenticated
  using (usuario_id = auth.uid())
  with check (usuario_id = auth.uid());

drop policy if exists "indisponibilidades: owner delete" on public.indisponibilidades;
create policy "indisponibilidades: owner delete"
  on public.indisponibilidades for delete to authenticated
  using (usuario_id = auth.uid());

commit;
