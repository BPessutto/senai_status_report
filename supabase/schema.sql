-- Schema do Painel de Assessorias (SENAI) no Supabase
-- Rode este arquivo inteiro em: Supabase > SQL Editor > New query > Run

-- Tudo abaixo roda como uma única transação: se qualquer statement falhar no
-- meio, o Postgres desfaz tudo (nenhuma tabela/função/policy fica alterada
-- pela metade). Reexecutar o arquivo inteiro continua seguro e idempotente.
begin;

create extension if not exists pgcrypto;

-- ============================================================
-- Tabela principal: uma linha por assessoria/projeto
-- ============================================================
create table if not exists public.assessorias (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  nome text not null,
  cliente_nome text,
  municipio text,
  proposta text,
  logo_url text,
  mostra_logo_bp boolean not null default true,
  ativo boolean not null default true,
  porte text check (porte in ('ME','EPP','DEMAIS')),
  data_contratacao date,
  prazo_encerramento_manual date,
  acao_educacional_realizada boolean not null default false,
  acao_educacional_data date,
  programa text check (programa in ('BP','MOVER')),
  carga_contratada integer,
  data_maxima_atendimento date,
  data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists assessorias_owner_idx on public.assessorias (owner_id);

-- ============================================================
-- Programa (B+P / MOVER Hands-On) — colunas pra instalações que já tinham a
-- tabela antes de o MOVER existir. programa NULL == B+P (compatibilidade
-- histórica, sem exigir migração das linhas existentes).
-- ============================================================
alter table public.assessorias add column if not exists programa text;
alter table public.assessorias add column if not exists carga_contratada integer;
alter table public.assessorias add column if not exists data_maxima_atendimento date;

-- drop + add (em vez de "add constraint if not exists", que o Postgres não
-- tem) reaplica a constraint com segurança a cada reexecução deste arquivo —
-- mesmo padrão já usado nas policies abaixo (drop policy if exists + create).
alter table public.assessorias drop constraint if exists assessorias_programa_check;
alter table public.assessorias add constraint assessorias_programa_check
  check (programa is null or programa in ('BP','MOVER'));

-- carga_contratada: sempre NULL fora do MOVER. No MOVER, NULL representa
-- "ainda não configurado" (a carga é escolhida depois, dentro da própria
-- assessoria); se preenchida, só pode ser 200/400/600. coalesce(programa,'BP')
-- normaliza programa NULL pra 'BP' antes de comparar, pra nunca comparar
-- contra NULL (o que faria a expressão toda avaliar NULL em vez de FALSE —
-- e o Postgres trata resultado NULL de CHECK como aprovado, só FALSE
-- rejeita). Sem essa normalização, uma linha com programa NULL e
-- carga_contratada preenchida por engano passaria batido. Cada ramo do OR
-- carrega sua própria condição de programa (em vez de um "programa <>
-- MOVER" solto na frente) pra nunca aprovar carga_contratada preenchida
-- numa linha não-MOVER só porque o primeiro ramo já deu TRUE.
alter table public.assessorias drop constraint if exists assessorias_carga_contratada_check;
alter table public.assessorias add constraint assessorias_carga_contratada_check
  check (
    (
      coalesce(programa,'BP') <> 'MOVER'
      and carga_contratada is null
    )
    or
    (
      coalesce(programa,'BP') = 'MOVER'
      and (
        carga_contratada is null
        or carga_contratada in (200,400,600)
      )
    )
  );

-- MOVER: as duas datas manuais nascem NULL (config feita depois, dentro da
-- própria assessoria) e só podem ser preenchidas juntas — nunca uma sem a
-- outra. A ordem entre elas (quando preenchidas) é a constraint seguinte.
alter table public.assessorias drop constraint if exists assessorias_mover_datas_obrigatorias_check;
alter table public.assessorias add constraint assessorias_mover_datas_obrigatorias_check
  check (
    programa is distinct from 'MOVER'
    or (data_contratacao is null) = (data_maxima_atendimento is null)
  );

alter table public.assessorias drop constraint if exists assessorias_mover_datas_ordem_check;
alter table public.assessorias add constraint assessorias_mover_datas_ordem_check
  check (
    programa is distinct from 'MOVER'
    or data_maxima_atendimento >= data_contratacao
  );

-- ============================================================
-- Dias de compensacao do consultor (bloqueio pessoal no calendario,
-- nao pertence a nenhuma assessoria especifica)
-- ============================================================
create table if not exists public.compensacoes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  data_iso date not null,
  horas numeric not null default 8,
  motivo text,
  created_at timestamptz not null default now(),
  unique (owner_id, data_iso)
);

create index if not exists compensacoes_owner_idx on public.compensacoes (owner_id);

alter table public.compensacoes enable row level security;

drop policy if exists "compensacoes: owner full access" on public.compensacoes;
create policy "compensacoes: owner full access"
  on public.compensacoes
  for all
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

-- ============================================================
-- Feriados municipais marcados manualmente pelo consultor (feriados
-- nacionais sao calculados no proprio app, nao precisam de tabela)
-- ============================================================
create table if not exists public.feriados_municipais (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  data_iso date not null,
  nome text not null,
  created_at timestamptz not null default now(),
  unique (owner_id, data_iso)
);

create index if not exists feriados_municipais_owner_idx on public.feriados_municipais (owner_id);

alter table public.feriados_municipais enable row level security;

drop policy if exists "feriados_municipais: owner full access" on public.feriados_municipais;
create policy "feriados_municipais: owner full access"
  on public.feriados_municipais
  for all
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

-- ============================================================
-- Consultores adicionais vinculados a uma assessoria (leitura completa,
-- sem edição). Antes era "assessoria_clientes" (acesso por e-mail pra
-- cliente externo); renomeado e ligado a um usuário real do sistema.
-- ============================================================
do $$
begin
  if to_regclass('public.assessoria_clientes') is not null
     and to_regclass('public.assessoria_colaboradores') is null then
    alter table public.assessoria_clientes rename to assessoria_colaboradores;
  end if;
end $$;

create table if not exists public.assessoria_colaboradores (
  id uuid primary key default gen_random_uuid(),
  assessoria_id uuid not null references public.assessorias(id) on delete cascade,
  email text,
  colaborador_id uuid references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (assessoria_id, email)
);

-- Colunas/constraints pra instalações que já tinham a tabela antes (o rename
-- acima só troca o nome, não traz coluna nova nem afrouxa a antiga sozinho).
alter table public.assessoria_colaboradores
  add column if not exists colaborador_id uuid references auth.users(id) on delete cascade;
alter table public.assessoria_colaboradores
  alter column email drop not null;

create index if not exists assessoria_colaboradores_assessoria_idx on public.assessoria_colaboradores (assessoria_id);

create unique index if not exists assessoria_colaboradores_assessoria_colab_idx
  on public.assessoria_colaboradores (assessoria_id, colaborador_id)
  where colaborador_id is not null;

-- ============================================================
-- Perfis (papel de cada usuário: consultor ou gestor). O gestor enxerga e
-- pode editar as assessorias de todos os consultores, pra acompanhar quem
-- está em que empresa/compensando hoje.
-- ============================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  nome text,
  role text not null default 'consultor' check (role in ('consultor','gestor')),
  created_at timestamptz not null default now()
);

-- Cria automaticamente o perfil (papel "consultor") de todo novo usuário que se cadastra.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, nome)
  values (new.id, new.email, initcap(replace(split_part(new.email, '@', 1), '.', ' ')))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- Preenche o perfil de quem já tinha conta antes dessa tabela existir.
insert into public.profiles (id, email, nome)
select id, email, initcap(replace(split_part(email, '@', 1), '.', ' '))
from auth.users
on conflict (id) do nothing;

-- ============================================================
-- updated_at automático
-- ============================================================
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists assessorias_set_updated_at on public.assessorias;
create trigger assessorias_set_updated_at
before update on public.assessorias
for each row execute function public.set_updated_at();

-- ============================================================
-- Funções auxiliares (SECURITY DEFINER)
-- ============================================================
-- As políticas de assessorias e assessoria_colaboradores precisam se checar
-- mutuamente. Se isso for feito com subqueries diretas dentro das próprias
-- políticas, o Postgres entra em recursão infinita (a política de uma
-- tabela consulta a outra, que consulta a primeira de novo, sem parar).
-- Encapsular a checagem em funções SECURITY DEFINER quebra esse loop: a
-- função roda com o privilégio de quem a criou (dono das tabelas), então a
-- consulta interna não reaciona o RLS.
create or replace function public.is_assessoria_owner(target_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.assessorias a
    where a.id = target_id and a.owner_id = auth.uid()
  );
$$;

-- A policy antiga "assessorias: client read access" ainda referencia essa
-- função numa instalação já existente. Sem removê-la primeiro, o DROP
-- FUNCTION abaixo falharia por dependência — removida aqui, explicitamente,
-- em vez de usar CASCADE (que apagaria qualquer coisa que dependesse da
-- função, prevista ou não). A policy nova equivalente é recriada mais abaixo,
-- na seção de RLS, já sem depender mais dessa função antiga.
drop policy if exists "assessorias: client read access" on public.assessorias;
drop function if exists public.has_client_access(uuid);

create or replace function public.has_collaborator_access(target_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.assessoria_colaboradores ac
    where ac.assessoria_id = target_id
      and ac.colaborador_id = auth.uid()
  );
$$;

-- Só quem já está autenticado tem uso legítimo pra essa checagem; anon não
-- precisa (e não deve) conseguir chamá-la.
revoke execute on function public.has_collaborator_access(uuid) from public;
grant execute on function public.has_collaborator_access(uuid) to authenticated;

-- Lista mínima de consultores cadastrados, pra escolher quem convidar pra uma
-- assessoria. Expõe só id/nome/email de quem tem role='consultor' (nunca
-- gestor), e nunca o próprio usuário que está chamando.
create or replace function public.list_consultores()
returns table(id uuid, nome text, email text)
language sql
security definer
set search_path = public
stable
as $$
  select p.id, p.nome, p.email
  from public.profiles p
  where p.role = 'consultor' and p.id <> auth.uid()
  order by p.nome;
$$;

-- Sem uso legítimo por anon (retornaria vazio mesmo, já que auth.uid() seria
-- null ali dentro, mas não custa fechar a porta em vez de confiar só nisso).
revoke execute on function public.list_consultores() from public;
grant execute on function public.list_consultores() to authenticated;

-- Responde só "esse consultor está disponível nessa data?", sem expor nada
-- da assessoria/cliente onde ele estiver ocupado. Quem chama precisa ser
-- dono (ou gestor) da assessoria de origem, e o consultor perguntado precisa
-- estar vinculado a essa mesma assessoria de origem (dono ou colaborador) —
-- isso impede consultar a agenda de qualquer usuário do sistema à vontade.
create or replace function public.consultor_ocupado_em(
  assessoria_origem_id uuid,
  consultor_id uuid,
  data_consulta date,
  ignorar_assessoria_id uuid default null
)
returns table(ocupado boolean, horas numeric, tipo text)
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  pode_consultar boolean;
  esta_vinculado boolean;
  data_iso text := data_consulta::text;
  horas_realizadas numeric := 0;
  horas_planejadas numeric := 0;
  horas_compensacao numeric := 0;
begin
  select (a.owner_id = auth.uid()) or public.is_gestor()
    into pode_consultar
    from public.assessorias a
    where a.id = assessoria_origem_id;

  if pode_consultar is not true then
    raise exception 'not authorized to check schedule from this assessoria';
  end if;

  select
    exists (select 1 from public.assessorias a where a.id = assessoria_origem_id and a.owner_id = consultor_id)
    or exists (
      select 1 from public.assessoria_colaboradores ac
      where ac.assessoria_id = assessoria_origem_id and ac.colaborador_id = consultor_id
    )
    into esta_vinculado;

  if esta_vinculado is not true then
    raise exception 'consultor is not linked to origin assessoria';
  end if;

  -- Todas as assessorias onde esse consultor participa (dono ou colaborador),
  -- exceto a que está sendo editada agora (pra não acusar conflito consigo mesma).
  with assessorias_do_consultor as (
    select a.id, a.owner_id, a.data
    from public.assessorias a
    where (
      a.owner_id = consultor_id
      or exists (
        select 1 from public.assessoria_colaboradores ac
        where ac.assessoria_id = a.id and ac.colaborador_id = consultor_id
      )
    )
    and (ignorar_assessoria_id is null or a.id <> ignorar_assessoria_id)
  ),
  visitas_no_dia as (
    select adc.owner_id, elem
    from assessorias_do_consultor adc,
         jsonb_array_elements(coalesce(adc.data->'visitas', '[]'::jsonb)) elem
    where elem->>'dataISO' = data_iso
  ),
  planejadas_no_dia as (
    select adc.owner_id, elem
    from assessorias_do_consultor adc,
         jsonb_array_elements(coalesce(adc.data->'visitasPlanejadas', '[]'::jsonb)) elem
    where elem->>'dataISO' = data_iso
  )
  select coalesce(sum(
    case
      when jsonb_array_length(coalesce(v.elem->'participantes', '[]'::jsonb)) > 0 then coalesce((
        select (part->>'horas')::numeric
        from jsonb_array_elements(v.elem->'participantes') part
        where part->>'consultorId' = consultor_id::text
        limit 1
      ), 0)
      when v.owner_id = consultor_id then coalesce((v.elem->>'horasNoDia')::numeric, 0)
      else 0
    end
  ), 0)
  into horas_realizadas
  from visitas_no_dia v;

  select coalesce(sum(
    case
      when jsonb_array_length(coalesce(p.elem->'participantes', '[]'::jsonb)) > 0 then coalesce((
        select (part->>'horas')::numeric
        from jsonb_array_elements(p.elem->'participantes') part
        where part->>'consultorId' = consultor_id::text
        limit 1
      ), 0)
      when p.owner_id = consultor_id then coalesce((p.elem->>'horas')::numeric, 0)
      else 0
    end
  ), 0)
  into horas_planejadas
  from planejadas_no_dia p;

  select coalesce(sum(c.horas), 0)
    into horas_compensacao
    from public.compensacoes c
    where c.owner_id = consultor_id and c.data_iso = data_consulta;

  if horas_compensacao > 0 then
    return query select true, horas_compensacao, 'compensacao';
  elsif exists (
    select 1 from public.feriados_municipais f
    where f.owner_id = consultor_id and f.data_iso = data_consulta
  ) then
    return query select true, 0::numeric, 'feriado';
  elsif horas_realizadas > 0 then
    return query select true, horas_realizadas, 'realizada';
  elsif horas_planejadas > 0 then
    return query select true, horas_planejadas, 'planejada';
  else
    return query select false, 0::numeric, null::text;
  end if;
end;
$$;

-- Mesmo com as validações internas (dono/gestor da origem + consultor
-- vinculado à mesma origem), fechar a porta de quem pode nem tentar chamar.
revoke execute on function public.consultor_ocupado_em(uuid, uuid, date, uuid) from public;
grant execute on function public.consultor_ocupado_em(uuid, uuid, date, uuid) to authenticated;

-- O gestor tem papel 'gestor' na tabela profiles. Função SECURITY DEFINER
-- pelo mesmo motivo das duas acima: evita recursão na política de profiles.
create or replace function public.is_gestor()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and role = 'gestor'
  );
$$;

-- ============================================================
-- Row Level Security
-- ============================================================
alter table public.assessorias enable row level security;
alter table public.assessoria_colaboradores enable row level security;
alter table public.profiles enable row level security;

-- Cada usuário lê o próprio perfil; o gestor lê o perfil de todo mundo
-- (pra montar a lista de consultores no painel gerencial).
drop policy if exists "profiles: self read" on public.profiles;
create policy "profiles: self read"
  on public.profiles
  for select
  using (id = auth.uid());

drop policy if exists "profiles: gestor read all" on public.profiles;
create policy "profiles: gestor read all"
  on public.profiles
  for select
  using (public.is_gestor());

-- Gestor tem acesso total (leitura e edição) às assessorias, compensações e
-- feriados de qualquer consultor — ele tem autonomia pra mexer se precisar.
drop policy if exists "assessorias: gestor full access" on public.assessorias;
create policy "assessorias: gestor full access"
  on public.assessorias
  for all
  using (public.is_gestor())
  with check (public.is_gestor());

drop policy if exists "compensacoes: gestor full access" on public.compensacoes;
create policy "compensacoes: gestor full access"
  on public.compensacoes
  for all
  using (public.is_gestor())
  with check (public.is_gestor());

drop policy if exists "feriados_municipais: gestor full access" on public.feriados_municipais;
create policy "feriados_municipais: gestor full access"
  on public.feriados_municipais
  for all
  using (public.is_gestor())
  with check (public.is_gestor());

-- Faltava: sem isso o gestor não enxerga quem colabora com quem (necessário
-- pra métricas pessoais corretas em gestor.html — Passo 7).
drop policy if exists "assessoria_colaboradores: gestor full access" on public.assessoria_colaboradores;
create policy "assessoria_colaboradores: gestor full access"
  on public.assessoria_colaboradores
  for all
  using (public.is_gestor())
  with check (public.is_gestor());

-- Dono (consultor) tem acesso total às suas próprias assessorias
drop policy if exists "assessorias: owner full access" on public.assessorias;
create policy "assessorias: owner full access"
  on public.assessorias
  for all
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

-- Consultor vinculado como colaborador só pode LER a assessoria (nunca editar).
-- A policy antiga já foi removida lá em cima, antes do DROP FUNCTION da
-- has_client_access; aqui só recriamos a nova, apontando pra função nova.
drop policy if exists "assessorias: collaborator read access" on public.assessorias;
create policy "assessorias: collaborator read access"
  on public.assessorias
  for select
  using (public.has_collaborator_access(id));

-- Só o dono da assessoria pode gerenciar quem está vinculado como colaborador
drop policy if exists "assessoria_clientes: owner manage" on public.assessoria_colaboradores;
drop policy if exists "assessoria_colaboradores: owner manage" on public.assessoria_colaboradores;
create policy "assessoria_colaboradores: owner manage"
  on public.assessoria_colaboradores
  for all
  using (public.is_assessoria_owner(assessoria_id))
  with check (public.is_assessoria_owner(assessoria_id));

-- Dono e qualquer colaborador vinculado podem LER a lista de colaboradores da
-- mesma assessoria (necessário pra UI mostrar "quem mais está nessa assessoria").
drop policy if exists "assessoria_colaboradores: participant read" on public.assessoria_colaboradores;
create policy "assessoria_colaboradores: participant read"
  on public.assessoria_colaboradores
  for select
  using (public.is_assessoria_owner(assessoria_id) or public.has_collaborator_access(assessoria_id));

-- ============================================================
-- Perfil "apoio" + fila de lançamentos (SGSET)
--
-- Substitui o fluxo manual de e-mail pro apoio: o consultor marca uma
-- visita como "enviar para lançamento", isso vira uma ou mais linhas em
-- public.lancamentos (uma por consultor, já que uma mesma visita pode
-- ter horas de mais de um consultor), e um usuário com role 'apoio'
-- consolida essas linhas numa tela própria depois de lançar no SGSET
-- externo. O apoio nunca recebe acesso a assessorias/profiles/
-- compensacoes: toda leitura e escrita dele passa por função
-- SECURITY DEFINER, que expõe só os campos necessários.
--
-- Reaproveita public.list_consultores() (já definida acima, seção MOVER/
-- colaboradores) pro seletor de "adicionar consultor" no painel de envio —
-- não recria uma função equivalente aqui.
-- ============================================================

-- profiles.role passa a aceitar também 'apoio'. Descobre o nome real da
-- constraint de check em vez de assumir um nome fixo (pode já ter sido
-- criada com outro nome em algum ambiente) e recria com nome canônico.
do $$
declare
  v_constraint_name text;
begin
  select con.conname into v_constraint_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'profiles'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) ilike '%role%';

  if v_constraint_name is not null then
    execute format('alter table public.profiles drop constraint %I', v_constraint_name);
  end if;
end $$;

alter table public.profiles
  add constraint profiles_role_check check (role in ('consultor','gestor','apoio'));

-- Uma linha por (assessoria, visita, consultor) — visita_id é o v.id
-- gerado no JSONB da assessoria (dashboard.html), não uma FK de verdade
-- porque visitas não são linhas de tabela. empresa_nome/municipio/
-- consultor_nome ficam denormalizados na criação: assim a tela do apoio
-- não precisa fazer join nenhum em assessorias/profiles (nem por baixo
-- dos panos, dentro da função SECURITY DEFINER), o que mantém o acesso
-- do apoio restrito só a esta tabela.
--
-- Sem UNIQUE de tabela em (assessoria_id, visita_id, consultor_id): uma
-- linha cancelada não pode continuar bloqueando um reenvio corrigido do
-- mesmo consultor pra mesma visita. A unicidade real vem do índice único
-- parcial abaixo, que ignora linhas 'cancelado'.
create table if not exists public.lancamentos (
  id uuid primary key default gen_random_uuid(),
  assessoria_id uuid not null references public.assessorias(id) on delete cascade,
  visita_id text not null,
  data_visita date not null,
  empresa_nome text not null,
  proposta text,
  descricao_visita text,
  municipio text,
  programa text not null default 'BP' check (programa in ('BP','MOVER')),
  consultor_id uuid not null references auth.users(id),
  consultor_nome text not null,
  horas numeric not null check (horas > 0),
  status text not null default 'pendente' check (status in ('pendente','consolidado','cancelado')),
  observacao text,
  criado_por uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  consolidado_por uuid references auth.users(id),
  consolidado_por_nome text,
  consolidado_em timestamptz,
  cancelado_por uuid references auth.users(id),
  cancelado_em timestamptz
);

-- Migração idempotente pra quando public.lancamentos já existe no banco (o
-- CREATE TABLE acima não roda de novo nesse caso, então as colunas novas
-- não apareceriam sem isso). Nullable de propósito: lançamentos criados
-- antes desta coluna existir ficam com null (apoio.html mostra "—") — um
-- backfill best-effort é possível a partir de assessorias.data->visitas,
-- mas é rodado à parte, sob demanda, não por este schema.
alter table public.lancamentos
  add column if not exists proposta text,
  add column if not exists descricao_visita text;

-- Bloqueia duplicidade entre linhas ativas (pendente ou consolidado) do
-- mesmo consultor na mesma visita, mas libera reenvio depois que a linha
-- anterior foi cancelada (status <> 'cancelado' fica de fora do índice).
create unique index if not exists lancamentos_unico_ativo_idx
  on public.lancamentos (assessoria_id, visita_id, consultor_id)
  where status <> 'cancelado';

create index if not exists lancamentos_status_idx on public.lancamentos (status);
create index if not exists lancamentos_consultor_idx on public.lancamentos (consultor_id);
create index if not exists lancamentos_assessoria_idx on public.lancamentos (assessoria_id);
create index if not exists lancamentos_criado_por_idx on public.lancamentos (criado_por);

alter table public.lancamentos enable row level security;

-- Consultor: só INSERT (do que ele mesmo envia, só da própria assessoria)
-- e SELECT (do que ele mesmo criou). Sem UPDATE/DELETE direto — qualquer
-- mudança de status é feita pelas funções abaixo.
drop policy if exists "lancamentos: consultor insere o que envia" on public.lancamentos;
create policy "lancamentos: consultor insere o que envia"
  on public.lancamentos
  for insert
  with check (criado_por = auth.uid() and public.is_assessoria_owner(assessoria_id));

drop policy if exists "lancamentos: consultor ve o que enviou" on public.lancamentos;
create policy "lancamentos: consultor ve o que enviou"
  on public.lancamentos
  for select
  using (criado_por = auth.uid());

-- Gestor: acesso total, mesmo padrão já usado nas outras tabelas (escape
-- hatch manual se precisar corrigir algo fora do fluxo normal).
drop policy if exists "lancamentos: gestor full access" on public.lancamentos;
create policy "lancamentos: gestor full access"
  on public.lancamentos
  for all
  using (public.is_gestor())
  with check (public.is_gestor());

-- Nenhuma policy é criada aqui para 'apoio': ele não tem nenhum acesso
-- direto a esta tabela. Toda leitura e escrita do apoio passa pelas
-- funções SECURITY DEFINER abaixo, que verificam is_apoio() no corpo.

create or replace function public.is_apoio()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and role = 'apoio'
  );
$$;
revoke all on function public.is_apoio() from public;
grant execute on function public.is_apoio() to authenticated;

-- Leitura da fila pelo apoio. p_status = 'pendente' (default) pra fila
-- principal; null ou 'consolidado'/'cancelado' pra histórico. Cancelados
-- não aparecem na fila principal porque ela filtra por status='pendente'.
create or replace function public.apoio_listar_lancamentos(p_status text default 'pendente')
returns setof public.lancamentos
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  if not public.is_apoio() then
    raise exception 'Acesso restrito ao perfil apoio';
  end if;

  return query
    select * from public.lancamentos
    where (p_status is null or status = p_status)
    order by data_visita desc;
end;
$$;
revoke all on function public.apoio_listar_lancamentos(text) from public;
grant execute on function public.apoio_listar_lancamentos(text) to authenticated;

-- Consolidação: só apoio, só linha ainda 'pendente'. Se nenhuma linha for
-- afetada (id inexistente, já consolidada ou já cancelada), estoura
-- exceção em vez de devolver sucesso silencioso.
create or replace function public.apoio_consolidar_lancamento(p_id uuid, p_observacao text default null)
returns public.lancamentos
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nome text;
  v_row public.lancamentos;
begin
  if not public.is_apoio() then
    raise exception 'Acesso restrito ao perfil apoio';
  end if;

  select nome into v_nome from public.profiles where id = auth.uid();

  update public.lancamentos
    set status = 'consolidado',
        consolidado_por = auth.uid(),
        consolidado_por_nome = coalesce(v_nome, 'Apoio'),
        consolidado_em = now(),
        observacao = coalesce(p_observacao, observacao)
    where id = p_id and status = 'pendente'
    returning * into v_row;

  if v_row.id is null then
    raise exception 'Lançamento não encontrado ou já consolidado' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;
revoke all on function public.apoio_consolidar_lancamento(uuid, text) from public;
grant execute on function public.apoio_consolidar_lancamento(uuid, text) to authenticated;

-- Cancelamento pelo próprio consultor que enviou, só enquanto 'pendente'.
-- Não apaga a linha (auditoria): marca status = 'cancelado' e registra
-- quem/quando. Uma linha já 'consolidado' nunca pode ser cancelada (fora
-- do where, então não é afetada — e o erro abaixo cobre esse caso). Sem
-- linha afetada, estoura exceção clara em vez de sucesso silencioso. O
-- índice único parcial (lancamentos_unico_ativo_idx) libera reenvio do
-- mesmo consultor/visita assim que esta linha vira 'cancelado'.
create or replace function public.cancelar_lancamento_pendente(p_id uuid)
returns public.lancamentos
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.lancamentos;
begin
  update public.lancamentos
    set status = 'cancelado',
        cancelado_por = auth.uid(),
        cancelado_em = now()
    where id = p_id and criado_por = auth.uid() and status = 'pendente'
    returning * into v_row;

  if v_row.id is null then
    raise exception 'Lançamento não encontrado, não é seu ou já foi consolidado/cancelado' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;
revoke all on function public.cancelar_lancamento_pendente(uuid) from public;
grant execute on function public.cancelar_lancamento_pendente(uuid) to authenticated;

-- ============================================================
-- Diagnóstico e Prospecção (public.atividades_consultor)
--
-- Registro simples de serviço do consultor que não é uma assessoria:
-- não tem fases, entregáveis, planejamento de visitas nem painel próprio.
-- Uma tabela só, com "tipo" discriminando 'diagnostico'/'prospeccao' — os
-- dois compartilham owner/empresa/cidade/observação; a diferença real está
-- em quais campos são obrigatórios, resolvido com check constraints
-- condicionais por tipo, não com duas tabelas.
--
-- data_fim fica sempre NULL para diagnóstico (a "Data" do formulário é só
-- data_inicio) — evita duplicar a mesma data em duas colunas; só prospecção
-- usa o par data_inicio/data_fim como período.
-- ============================================================
create table if not exists public.atividades_consultor (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  tipo text not null,
  empresa_nome text not null,
  cidade text,
  proposta text,
  programa text,
  ponto_focal text,
  telefone text,
  data_inicio date,
  data_fim date,
  horas numeric,
  descricao text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint atividades_consultor_tipo_chk
    check (tipo in ('diagnostico','prospeccao')),

  -- programa aceita NULL (prospecção não usa) mas, quando preenchido, só os
  -- 3 valores canônicos — nomes por extenso (ex.: "Brasil + Produtivo")
  -- existem só na UI, nunca aqui.
  constraint atividades_consultor_programa_chk
    check (programa is null or programa in ('BP','MOVER','JTD')),

  -- quando informado (nos dois tipos), horas sempre positivo.
  constraint atividades_consultor_horas_chk
    check (horas is null or horas > 0),

  -- quando os dois estão preenchidos, data_fim nunca antes de data_inicio.
  constraint atividades_consultor_periodo_chk
    check (data_fim is null or data_inicio is null or data_fim >= data_inicio),

  -- diagnóstico: cidade, proposta, programa, data e horas são obrigatórios;
  -- data_fim fica de fora de propósito (só prospecção usa período).
  constraint atividades_consultor_diagnostico_chk
    check (
      tipo <> 'diagnostico'
      or (
        cidade is not null
        and proposta is not null
        and programa is not null
        and data_inicio is not null
        and data_fim is null
        and horas is not null
      )
    ),

  -- prospecção: ponto focal, telefone, cidade e o período completo são
  -- obrigatórios; proposta/programa (coisas de diagnóstico) ficam de fora;
  -- horas ainda não é contabilizada nesta primeira versão, então tem que
  -- ficar NULL (evita registro "meio preenchido" que confundiria uma
  -- eventual integração futura com ocupação).
  constraint atividades_consultor_prospeccao_chk
    check (
      tipo <> 'prospeccao'
      or (
        ponto_focal is not null and telefone is not null and cidade is not null
        and data_inicio is not null and data_fim is not null
        and proposta is null and programa is null and horas is null
      )
    )
);

create index if not exists atividades_consultor_owner_idx on public.atividades_consultor (owner_id);
create index if not exists atividades_consultor_tipo_idx on public.atividades_consultor (tipo);
create index if not exists atividades_consultor_programa_idx on public.atividades_consultor (programa);
create index if not exists atividades_consultor_data_inicio_idx on public.atividades_consultor (data_inicio);

-- Mesmo helper de updated_at já usado em assessorias — nenhuma função nova.
drop trigger if exists atividades_consultor_set_updated_at on public.atividades_consultor;
create trigger atividades_consultor_set_updated_at
before update on public.atividades_consultor
for each row execute function public.set_updated_at();

alter table public.atividades_consultor enable row level security;

-- Consultor: CRUD completo, mas só nos próprios registros — 4 policies
-- separadas (em vez de "for all") pra deixar cada operação nomeada e
-- auditável por si só.
drop policy if exists "atividades_consultor: owner select" on public.atividades_consultor;
create policy "atividades_consultor: owner select"
  on public.atividades_consultor
  for select
  using (owner_id = auth.uid());

drop policy if exists "atividades_consultor: owner insert" on public.atividades_consultor;
create policy "atividades_consultor: owner insert"
  on public.atividades_consultor
  for insert
  with check (owner_id = auth.uid());

drop policy if exists "atividades_consultor: owner update" on public.atividades_consultor;
create policy "atividades_consultor: owner update"
  on public.atividades_consultor
  for update
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

drop policy if exists "atividades_consultor: owner delete" on public.atividades_consultor;
create policy "atividades_consultor: owner delete"
  on public.atividades_consultor
  for delete
  using (owner_id = auth.uid());

-- Gestor: só leitura, de propósito (mesmo espírito documentado de
-- gestor.html nunca escrever no banco) — sem policy de insert/update/delete.
drop policy if exists "atividades_consultor: gestor select" on public.atividades_consultor;
create policy "atividades_consultor: gestor select"
  on public.atividades_consultor
  for select
  using (public.is_gestor());

-- Apoio: nenhuma policy aqui — zero acesso, nem leitura. Diagnóstico e
-- Prospecção não têm nada a ver com a fila de lançamentos do SGSET.

-- ============================================================
-- Diagnóstico: consolidação/arquivamento (sem apagar registros)
--
-- status discrimina 'ativo' (aparece na listagem principal e no
-- calendário) de 'consolidado' (só na seção "Diagnósticos arquivados" de
-- painel.html, somente leitura). Coluna vive na tabela toda (compartilhada
-- com 'prospeccao'), mas hoje só o fluxo de diagnóstico grava/lê essas
-- colunas — prospecção nasce e permanece 'ativo' sem que nada a consulte.
--
-- Nenhuma policy de RLS nova: consolidar é um update comum no próprio
-- registro, já coberto por "atividades_consultor: owner update" acima.
-- ============================================================
alter table public.atividades_consultor
  add column if not exists status text not null default 'ativo',
  add column if not exists consolidado_em timestamptz,
  add column if not exists consolidado_por uuid references auth.users(id) on delete set null;

alter table public.atividades_consultor drop constraint if exists atividades_consultor_status_chk;
alter table public.atividades_consultor add constraint atividades_consultor_status_chk
  check (status in ('ativo','consolidado'));

create index if not exists atividades_consultor_status_idx on public.atividades_consultor (status);

-- ============================================================
-- MÓDULO DE TREINAMENTOS (migration avulsa equivalente:
-- supabase/migrations/2026-12-13_treinamentos.sql — manter os dois iguais)
-- ============================================================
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

-- ============================================================
-- Indisponibilidades (férias) — reduz a capacidade do Meu Dashboard
-- (mesmo bloco de supabase/migrations/2026-12-13_indisponibilidades.sql)
-- ============================================================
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

-- ============================================================
-- Compensações PLANEJADAS x REALIZADAS (linhas antigas = REALIZADA)
-- (mesmo bloco de supabase/migrations/2026-12-14_compensacoes_planejadas.sql)
-- ============================================================
-- DEFAULT 'REALIZADA' (constante) é só metadado no Postgres 11+: não reescreve a tabela
-- e já classifica as linhas existentes. O frontend novo grava 'PLANEJADA' explicitamente.
alter table public.compensacoes add column if not exists status text not null default 'REALIZADA';
alter table public.compensacoes add column if not exists confirmada_em timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.compensacoes'::regclass and conname = 'compensacoes_status_chk') then
    alter table public.compensacoes add constraint compensacoes_status_chk check (status in ('PLANEJADA', 'REALIZADA'));
  end if;
  -- NOT VALID: vale para linhas novas/alteradas, sem varrer nem reprovar histórico.
  if not exists (select 1 from pg_constraint where conrelid = 'public.compensacoes'::regclass and conname = 'compensacoes_horas_pos_chk') then
    alter table public.compensacoes add constraint compensacoes_horas_pos_chk check (horas is not null and horas > 0) not valid;
  end if;
end $$;

-- Integridade (vale também para quem ignora RLS, ex.: SQL Editor):
--  * o dono nunca muda;
--  * compensação REALIZADA não volta a PLANEJADA e não tem data nem horas alteradas
--    (apagar continua permitido, como sempre foi: é o fluxo "Remover compensação");
--  * PLANEJADA -> REALIZADA (confirmação) registra confirmada_em, na MESMA linha:
--    nunca cria outro registro.
create or replace function public.compensacoes_antes_gravar()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.owner_id is distinct from old.owner_id then
      raise exception 'O dono da compensação não pode ser alterado.';
    end if;
    if old.status = 'REALIZADA' then
      if new.status is distinct from old.status then
        raise exception 'Compensação já realizada não volta a ser planejada.';
      end if;
      if new.data_iso is distinct from old.data_iso or new.horas is distinct from old.horas then
        raise exception 'Compensação já realizada não pode ter data ou horas alteradas (remova e registre novamente).';
      end if;
      new.confirmada_em = old.confirmada_em;
    elsif new.status = 'REALIZADA' then
      new.confirmada_em = now();
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.compensacoes_antes_gravar() from public, anon, authenticated;

drop trigger if exists compensacoes_antes_gravar_trg on public.compensacoes;
create trigger compensacoes_antes_gravar_trg
before insert or update on public.compensacoes
for each row execute function public.compensacoes_antes_gravar();

commit;

-- Fim do schema.
-- Depois de rodar: vá em Authentication > Providers e confirme que "Email" está habilitado.
--
-- Para promover alguém a gestor (acesso total a todos os consultores),
-- a pessoa precisa já ter uma conta criada em login.html. Depois rode:
-- update public.profiles set role = 'gestor' where email = 'email-do-gestor@exemplo.com';
--
-- Para promover alguém a apoio (fila de lançamentos SGSET, sem acesso ao
-- resto do sistema), a pessoa precisa já ter uma conta criada em
-- login.html. Depois rode:
-- update public.profiles set role = 'apoio' where email = 'email-do-apoio@exemplo.com';
