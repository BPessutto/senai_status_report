-- Migration: compensações PLANEJADAS x REALIZADAS — 2026-12-14
--
-- ADITIVA e compatível com os dados existentes:
--  * acrescenta 2 colunas a public.compensacoes (status e confirmada_em);
--  * TODA linha antiga vira 'REALIZADA' (é o significado histórico: o calendário e
--    todos os cálculos sempre trataram cada linha como compensação efetivamente usada);
--  * não apaga, não reescreve linhas, não altera policies, grants, unique nem a FK.
-- Uma compensação PLANEJADA nunca reduz o saldo efetivo do banco; só o saldo projetado.
-- Idempotente e numa transação.
--
-- Verificação: supabase/migrations/2026-12-14_compensacoes_planejadas_verificacao.sql
-- O mesmo bloco está incorporado ao final de supabase/schema.sql.

begin;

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
