-- Migration: módulo de Treinamentos (2026-12-13)
--
-- NÃO DESTRUTIVA: só cria 3 tabelas, 5 funções e policies NOVAS. Não altera,
-- não apaga e não lê nenhuma tabela/função/policy existente (assessorias,
-- atividades_consultor, compensacoes, lancamentos, consultor_ocupado_em, ...).
-- Reexecutar o arquivo inteiro é seguro (idempotente) e roda numa transação:
-- se qualquer statement falhar, nada fica criado pela metade.
--
-- Pré-requisito: o schema base (supabase/schema.sql) já aplicado — esta
-- migration usa public.profiles, public.is_gestor() e public.set_updated_at().
--
-- Como aplicar: Supabase > SQL Editor > New query > cole este arquivo > Run.
-- Como verificar: rode supabase/migrations/2026-12-13_treinamentos_verificacao.sql.
--
-- O mesmo bloco já está incorporado ao final de supabase/schema.sql (quem
-- provisiona um projeto novo roda só o schema.sql).

begin;

-- ============================================================
-- Treinamentos
--
-- Modalidade independente de B+P/MOVER: sem porte, sem prazos, sem etapas,
-- sem carga 200/400/600. owner_id é o INSTRUTOR RESPONSÁVEL (= quem criou, V1);
-- os demais instrutores ficam em treinamento_instrutores.
--
-- carga_horaria (V1) é CARGA OPERACIONAL DE INSTRUTORES: a soma das horas de
-- todos os instrutores em todas as aulas (2 instrutores x 8h na mesma data =
-- 16h consumidas). NÃO é a carga pedagógica de hora-aula do curso.
--
-- Sem policy de DELETE de propósito: treinamento nunca é apagado (cancelar =
-- status 'cancelado'; encerrar = 'concluido'), pra preservar o histórico.
-- ============================================================
create table if not exists public.treinamentos (
  id uuid primary key default gen_random_uuid(),
  -- RESTRICT (não CASCADE): apagar a conta do responsável NÃO apaga o
  -- treinamento nem suas aulas — o delete da conta é recusado enquanto houver
  -- histórico. Mudar/anonimizar o responsável é um procedimento explícito
  -- (fora da V1), nunca um efeito colateral.
  owner_id uuid not null references auth.users(id) on delete restrict,
  -- Snapshot do nome do responsável (trigger, a partir de profiles): o
  -- instrutor vinculado não consegue ler o perfil do responsável (RLS).
  responsavel_nome text,
  empresa_nome text not null,
  nome text not null,
  carga_horaria numeric not null,
  data_inicio date,
  data_fim date,
  proposta text,
  observacoes text,
  status text not null default 'planejado',
  concluido_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint treinamentos_carga_chk check (carga_horaria > 0),
  constraint treinamentos_status_chk
    check (status in ('planejado','em_andamento','concluido','cancelado')),
  -- só coerência cronológica; data_fim nunca gera prazo/vencimento automático.
  constraint treinamentos_periodo_chk
    check (data_fim is null or data_inicio is null or data_fim >= data_inicio)
);

create index if not exists treinamentos_owner_idx on public.treinamentos (owner_id);
create index if not exists treinamentos_status_idx on public.treinamentos (status);
create index if not exists treinamentos_empresa_idx on public.treinamentos (empresa_nome);

-- ============================================================
-- Instrutores ADICIONAIS (o responsável fica só em treinamentos.owner_id).
-- instrutor_nome é snapshot (preenchido por trigger a partir de profiles) pra
-- o histórico não depender do perfil atual.
-- ============================================================
create table if not exists public.treinamento_instrutores (
  id uuid primary key default gen_random_uuid(),
  treinamento_id uuid not null references public.treinamentos(id) on delete restrict,
  instrutor_id uuid not null references auth.users(id) on delete restrict,
  instrutor_nome text,
  created_at timestamptz not null default now(),
  unique (treinamento_id, instrutor_id)
);

create index if not exists treinamento_instrutores_instrutor_idx
  on public.treinamento_instrutores (instrutor_id);

-- ============================================================
-- Aulas: UMA LINHA POR (treinamento, data, instrutor). Estrutura plana de
-- propósito (não JSONB), pra consultas futuras (Meu Dashboard) por instrutor,
-- treinamento, empresa, dia/mês/ano, horas e deslocamento.
--
-- Planejado x realizado na mesma linha: horas_planejadas nunca é apagada
-- (preserva "o que foi planejado"); ao realizar, horas_realizadas/
-- deslocamento_realizado são preenchidos e a linha deixa de contar como
-- "planejado" (a soma de planejado só olha realizada = false — sem dupla
-- contagem). Deslocamento vive na linha do próprio instrutor, nunca replicado.
-- Nada aqui é apagado em cascata (FKs RESTRICT): excluir a conta de quem tem
-- aulas, ou o treinamento que tem aulas, é recusado pelo banco. instrutor_nome
-- (snapshot) continua preservando quem foi mesmo se o perfil mudar.
-- ============================================================
create table if not exists public.treinamento_aulas (
  id uuid primary key default gen_random_uuid(),
  treinamento_id uuid not null references public.treinamentos(id) on delete restrict,
  data_iso date not null,
  instrutor_id uuid not null references auth.users(id) on delete restrict,
  instrutor_nome text,
  horas_planejadas numeric not null,
  deslocamento_planejado numeric not null default 0,
  realizada boolean not null default false,
  horas_realizadas numeric,
  deslocamento_realizado numeric,
  realizada_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint treinamento_aulas_horas_plan_chk check (horas_planejadas > 0),
  -- mesma regra de deslocamento do resto do sistema: opcional, até 2h.
  constraint treinamento_aulas_desloc_plan_chk
    check (deslocamento_planejado >= 0 and deslocamento_planejado <= 2),
  -- "is not null" explícito: CHECK que avalia NULL é APROVADO pelo Postgres
  -- (só FALSE rejeita), então "horas_realizadas > 0" sozinho deixaria passar
  -- realizada = true sem horas.
  constraint treinamento_aulas_realizacao_chk
    check (
      (realizada = false and horas_realizadas is null and deslocamento_realizado is null)
      or
      (realizada = true and horas_realizadas is not null and horas_realizadas > 0
        and coalesce(deslocamento_realizado, 0) >= 0
        and coalesce(deslocamento_realizado, 0) <= 2)
    )
);

-- Impede alocação duplicada (mesmo treinamento + data + instrutor).
create unique index if not exists treinamento_aulas_unica_idx
  on public.treinamento_aulas (treinamento_id, data_iso, instrutor_id);
create index if not exists treinamento_aulas_treinamento_idx on public.treinamento_aulas (treinamento_id);
create index if not exists treinamento_aulas_instrutor_data_idx on public.treinamento_aulas (instrutor_id, data_iso);
create index if not exists treinamento_aulas_data_idx on public.treinamento_aulas (data_iso);

-- ============================================================
-- Funções auxiliares (SECURITY DEFINER, mesmo motivo de is_assessoria_owner:
-- as policies das 3 tabelas se checam mutuamente; sem isso haveria recursão).
-- ============================================================
create or replace function public.is_treinamento_owner(target_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.treinamentos t
    where t.id = target_id and t.owner_id = auth.uid()
  );
$$;
revoke execute on function public.is_treinamento_owner(uuid) from public;
-- No Supabase, "from public" NÃO remove o grant explícito de anon (default
-- privileges do projeto): revogar de anon explicitamente.
revoke execute on function public.is_treinamento_owner(uuid) from anon;
grant execute on function public.is_treinamento_owner(uuid) to authenticated;

create or replace function public.is_treinamento_instrutor(target_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.treinamento_instrutores ti
    where ti.treinamento_id = target_id and ti.instrutor_id = auth.uid()
  );
$$;
revoke execute on function public.is_treinamento_instrutor(uuid) from public;
-- No Supabase, "from public" NÃO remove o grant explícito de anon (default
-- privileges do projeto): revogar de anon explicitamente.
revoke execute on function public.is_treinamento_instrutor(uuid) from anon;
grant execute on function public.is_treinamento_instrutor(uuid) to authenticated;

-- ============================================================
-- Triggers de integridade (regras que não podem depender só do front)
-- Funções de trigger não precisam de EXECUTE pra quem dispara (o Postgres não
-- checa EXECUTE do invocador ao disparar um trigger); revogado de public, anon
-- e authenticated (no Supabase, anon/authenticated recebem EXECUTE explícito
-- por default privileges — "from public" sozinho não basta).
-- ============================================================

-- treinamentos: updated_at + concluido_em acompanha o status (nunca à mão) +
-- nome do responsável (snapshot do perfil, só na criação).
create or replace function public.treinamentos_antes_gravar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Sem transferência de propriedade (V1): vale pra qualquer papel, inclusive
  -- quem ignora RLS (SQL Editor). A RLS (with check owner_id = auth.uid())
  -- já impede o cliente; este trigger fecha o resto.
  if tg_op = 'UPDATE' and new.owner_id is distinct from old.owner_id then
    raise exception 'O instrutor responsável não pode ser alterado.';
  end if;
  new.updated_at = now();
  if tg_op = 'INSERT' then
    select coalesce(nullif(trim(p.nome), ''), p.email) into new.responsavel_nome
    from public.profiles p where p.id = new.owner_id;
  else
    new.responsavel_nome = old.responsavel_nome;
  end if;
  if new.status = 'concluido' then
    if tg_op = 'INSERT' or old.status is distinct from 'concluido' or new.concluido_em is null then
      new.concluido_em = coalesce(new.concluido_em, now());
    end if;
  else
    new.concluido_em = null;
  end if;
  return new;
end;
$$;
revoke execute on function public.treinamentos_antes_gravar() from public, anon, authenticated;

drop trigger if exists treinamentos_antes_gravar_trg on public.treinamentos;
create trigger treinamentos_antes_gravar_trg
before insert or update on public.treinamentos
for each row execute function public.treinamentos_antes_gravar();

-- Vínculo de instrutor: o responsável não entra na lista de adicionais, e o
-- nome (snapshot) vem do perfil — nunca do cliente.
create or replace function public.treinamento_instrutores_antes_inserir()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.treinamentos where id = new.treinamento_id;
  if v_owner is null then
    raise exception 'Treinamento inexistente.';
  end if;
  if new.instrutor_id = v_owner then
    raise exception 'O instrutor responsável já faz parte do treinamento.';
  end if;
  select coalesce(nullif(trim(p.nome), ''), p.email) into new.instrutor_nome
  from public.profiles p where p.id = new.instrutor_id;
  if new.instrutor_nome is null then
    raise exception 'Instrutor não encontrado.';
  end if;
  return new;
end;
$$;
revoke execute on function public.treinamento_instrutores_antes_inserir() from public, anon, authenticated;

drop trigger if exists treinamento_instrutores_antes_inserir_trg on public.treinamento_instrutores;
create trigger treinamento_instrutores_antes_inserir_trg
before insert on public.treinamento_instrutores
for each row execute function public.treinamento_instrutores_antes_inserir();

-- Remover instrutor: só se não tiver aula PLANEJADA pendente. Aulas realizadas
-- não são tocadas (nenhuma FK do vínculo pras aulas) — histórico preservado.
create or replace function public.treinamento_instrutores_antes_remover()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.treinamento_aulas a
    where a.treinamento_id = old.treinamento_id
      and a.instrutor_id = old.instrutor_id
      and a.realizada = false
  ) then
    raise exception 'Este instrutor ainda tem aulas planejadas pendentes. Remova-as do planejamento antes de retirá-lo da equipe.';
  end if;
  return old;
end;
$$;
revoke execute on function public.treinamento_instrutores_antes_remover() from public, anon, authenticated;

drop trigger if exists treinamento_instrutores_antes_remover_trg on public.treinamento_instrutores;
create trigger treinamento_instrutores_antes_remover_trg
before delete on public.treinamento_instrutores
for each row execute function public.treinamento_instrutores_antes_remover();

-- Aula: instrutor precisa ser o responsável ou estar vinculado; nome vem do
-- perfil; aula realizada não volta atrás nem muda de data/instrutor/treinamento.
create or replace function public.treinamento_aulas_antes_gravar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  if tg_op = 'UPDATE' then
    -- Aula nunca é transferida entre treinamentos (planejada ou realizada):
    -- remova a planejada e crie outra no treinamento correto.
    if new.treinamento_id is distinct from old.treinamento_id then
      raise exception 'Uma aula não pode ser transferida para outro treinamento. Remova a aula planejada e crie outra no treinamento correto.';
    end if;
    -- Aula REALIZADA é imutável (V1): nenhuma coluna muda (data, instrutor,
    -- horas planejadas/realizadas, deslocamentos, nome, carimbo). Só
    -- updated_at é ignorado na comparação. Correção futura = procedimento
    -- explícito e auditável, nunca um UPDATE comum.
    if old.realizada
       and (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then
      raise exception 'Aula já realizada: o registro é imutável (data, instrutor, horas e deslocamentos não podem ser alterados).';
    end if;
  end if;

  if tg_op = 'INSERT' or new.instrutor_id is distinct from old.instrutor_id then
    if new.instrutor_id is null then
      raise exception 'Instrutor obrigatório.';
    end if;
    select owner_id into v_owner from public.treinamentos where id = new.treinamento_id;
    if v_owner is null then
      raise exception 'Treinamento inexistente.';
    end if;
    if new.instrutor_id <> v_owner and not exists (
      select 1 from public.treinamento_instrutores ti
      where ti.treinamento_id = new.treinamento_id and ti.instrutor_id = new.instrutor_id
    ) then
      raise exception 'O instrutor precisa fazer parte da equipe do treinamento.';
    end if;
    select coalesce(nullif(trim(p.nome), ''), p.email) into new.instrutor_nome
    from public.profiles p where p.id = new.instrutor_id;
  end if;

  -- Carimbo de realização é sempre do servidor (cliente não forja a data).
  if new.realizada and (tg_op = 'INSERT' or not old.realizada) then
    new.realizada_em = now();
  end if;
  new.updated_at = now();
  return new;
end;
$$;
revoke execute on function public.treinamento_aulas_antes_gravar() from public, anon, authenticated;

-- Aula realizada nunca é apagada — nem por quem ignora RLS (SQL Editor). A
-- policy de DELETE já restringe o cliente a aulas não realizadas.
create or replace function public.treinamento_aulas_antes_apagar()
returns trigger
language plpgsql
as $$
begin
  if old.realizada then
    raise exception 'Aula já realizada não pode ser apagada.';
  end if;
  return old;
end;
$$;
revoke execute on function public.treinamento_aulas_antes_apagar() from public, anon, authenticated;

drop trigger if exists treinamento_aulas_antes_apagar_trg on public.treinamento_aulas;
create trigger treinamento_aulas_antes_apagar_trg
before delete on public.treinamento_aulas
for each row execute function public.treinamento_aulas_antes_apagar();

drop trigger if exists treinamento_aulas_antes_gravar_trg on public.treinamento_aulas;
create trigger treinamento_aulas_antes_gravar_trg
before insert or update on public.treinamento_aulas
for each row execute function public.treinamento_aulas_antes_gravar();

-- ============================================================
-- Row Level Security
-- Responsável (owner): escreve tudo do seu treinamento.
-- Instrutor vinculado: SOMENTE LEITURA (padrão dos colaboradores de assessoria).
-- Gestor: SOMENTE LEITURA (padrão de atividades_consultor).
-- Sem vínculo: nenhum acesso. Apoio: nenhuma policy = zero acesso.
-- ============================================================
alter table public.treinamentos enable row level security;
alter table public.treinamento_instrutores enable row level security;
alter table public.treinamento_aulas enable row level security;

-- treinamentos -------------------------------------------------
drop policy if exists "treinamentos: owner select" on public.treinamentos;
create policy "treinamentos: owner select"
  on public.treinamentos for select
  using (owner_id = auth.uid());

drop policy if exists "treinamentos: owner insert" on public.treinamentos;
create policy "treinamentos: owner insert"
  on public.treinamentos for insert
  with check (owner_id = auth.uid());

drop policy if exists "treinamentos: owner update" on public.treinamentos;
create policy "treinamentos: owner update"
  on public.treinamentos for update
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

drop policy if exists "treinamentos: instrutor select" on public.treinamentos;
create policy "treinamentos: instrutor select"
  on public.treinamentos for select
  using (public.is_treinamento_instrutor(id));

drop policy if exists "treinamentos: gestor select" on public.treinamentos;
create policy "treinamentos: gestor select"
  on public.treinamentos for select
  using (public.is_gestor());

-- treinamento_instrutores -------------------------------------
drop policy if exists "treinamento_instrutores: owner select" on public.treinamento_instrutores;
create policy "treinamento_instrutores: owner select"
  on public.treinamento_instrutores for select
  using (public.is_treinamento_owner(treinamento_id));

drop policy if exists "treinamento_instrutores: owner insert" on public.treinamento_instrutores;
create policy "treinamento_instrutores: owner insert"
  on public.treinamento_instrutores for insert
  with check (public.is_treinamento_owner(treinamento_id));

drop policy if exists "treinamento_instrutores: owner delete" on public.treinamento_instrutores;
create policy "treinamento_instrutores: owner delete"
  on public.treinamento_instrutores for delete
  using (public.is_treinamento_owner(treinamento_id));

-- instrutor vinculado lê a equipe do próprio treinamento (UI "quem mais está").
drop policy if exists "treinamento_instrutores: instrutor select" on public.treinamento_instrutores;
create policy "treinamento_instrutores: instrutor select"
  on public.treinamento_instrutores for select
  using (public.is_treinamento_instrutor(treinamento_id));

drop policy if exists "treinamento_instrutores: gestor select" on public.treinamento_instrutores;
create policy "treinamento_instrutores: gestor select"
  on public.treinamento_instrutores for select
  using (public.is_gestor());

-- treinamento_aulas -------------------------------------------
drop policy if exists "treinamento_aulas: owner select" on public.treinamento_aulas;
create policy "treinamento_aulas: owner select"
  on public.treinamento_aulas for select
  using (public.is_treinamento_owner(treinamento_id));

drop policy if exists "treinamento_aulas: owner insert" on public.treinamento_aulas;
create policy "treinamento_aulas: owner insert"
  on public.treinamento_aulas for insert
  with check (public.is_treinamento_owner(treinamento_id));

drop policy if exists "treinamento_aulas: owner update" on public.treinamento_aulas;
create policy "treinamento_aulas: owner update"
  on public.treinamento_aulas for update
  using (public.is_treinamento_owner(treinamento_id))
  with check (public.is_treinamento_owner(treinamento_id));

-- Só dá pra apagar aula NÃO realizada: realizada é histórico, nunca apagada.
drop policy if exists "treinamento_aulas: owner delete planejadas" on public.treinamento_aulas;
create policy "treinamento_aulas: owner delete planejadas"
  on public.treinamento_aulas for delete
  using (public.is_treinamento_owner(treinamento_id) and realizada = false);

drop policy if exists "treinamento_aulas: instrutor select" on public.treinamento_aulas;
create policy "treinamento_aulas: instrutor select"
  on public.treinamento_aulas for select
  using (public.is_treinamento_instrutor(treinamento_id));

drop policy if exists "treinamento_aulas: gestor select" on public.treinamento_aulas;
create policy "treinamento_aulas: gestor select"
  on public.treinamento_aulas for select
  using (public.is_gestor());

commit;
