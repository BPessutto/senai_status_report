# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Painel de Assessorias — a static, no-build multi-page app (vanilla HTML/CSS/JS with ES modules) used by SENAI consultants to track consultancies for the B+P (Brasil Mais Produtivo) program. Backend is Supabase (Postgres + Auth + PostgREST + RLS); there is no server-side code in this repo. All UI text and code comments are in Portuguese (pt-BR) — keep new user-facing text and comments in Portuguese too, consistent with the rest of the codebase.

## Running locally

There is no build step, package.json, or test suite. Since the pages use ES modules, they must be served over HTTP (not opened via `file://`):

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`. `index.html` just redirects to `painel.html` (logged in) or `login.html` (logged out) based on the current Supabase session.

Verifying a change: there's no linter or test runner. The practical checks used in this repo are (a) opening the affected page in a browser and clicking through the golden path, and (b) for `<script type="module">` blocks, extracting the script and running `node --input-type=module --check` on it to catch syntax errors before committing.

## Supabase setup

`js/supabase-config.js` holds `window.SUPABASE_URL` and `window.SUPABASE_ANON_KEY` and **is committed to the repo** (not gitignored/secret) — cloning the repo is enough to get a working app pointed at the existing project. `supabase/schema.sql` is the full schema (run once in the Supabase SQL editor to provision a new project); `supabase/seed_vr_paineis_backup.json` is a one-off data import for the original pilot project. See `SETUP.md` for the full non-technical walkthrough (in Portuguese) given to the end user.

## Pages and roles

- `login.html` — Supabase email/password auth.
- `painel.html` — "Minhas Assessorias" / calendário geral: a consultant's list of their own assessorias plus a consolidated calendar view across all of them.
- `dashboard.html` — the per-assessoria workspace: stages/deliverables, visit logging (realized + planned), the assessoria's own calendar, printable report. This is the largest and most complex page.
- `meu-dashboard.html` — **Meu Dashboard**: indicadores individuais do consultor logado (ocupação, horas, deslocamento, banco de horas) e relatórios impressos mensal/anual (A4 paisagem, 1 página). Só lê; os dados são SEMPRE os do usuário da sessão (nada na URL escolhe o consultor). Ver seção própria abaixo.
- `gestor.html` — manager ("gestor") dashboard: cross-consultant overview (occupancy vs. target, banco de horas, active assessorias per consultant). Read-only aggregation — it never writes back to the database.

Role is stored in `public.profiles.role` (`consultor` | `gestor`), checked via the `is_gestor()` SQL function used in RLS policies. A gestor has full read/write access to every consultant's `assessorias`/`compensacoes`/`feriados_municipais` rows (not just aggregation).

An assessoria can also have other consultants linked to it via `public.assessoria_colaboradores` (checked via `has_collaborator_access()`, selected in the Nova/Editar assessoria modal from `list_consultores()`). A linked consultant gets read-only access to that one assessoria — they can never edit it, its deliverables, or its planning. This is not a separate app-level role: the UI never labels it as anything but "Consultor"/"Consultores", showing "Modo de visualização" for whoever isn't the assessoria's `owner_id` (the owner remains the sole write authority). There used to be a similar mechanism for inviting an external client by e-mail (`assessoria_clientes`/`has_client_access()`); it was fully replaced by this consultant-to-consultant model, external client access no longer exists.

`consultor_ocupado_em()` is a narrow-scope `SECURITY DEFINER` function, called from `dashboard.html` when planning a visit with participantes (see below): it answers "is this consultant already committed elsewhere on this date" — checking their own and collaborated-on assessorias plus compensações/feriados, without exposing which other assessoria/client that commitment belongs to. It only works between consultants already linked to the same origin assessoria — it is not a general cross-user schedule lookup. It only warns (via a confirm dialog); it never blocks planning outright, and it's only wired into new-entry planning, not into reagendamento or the visit-registration form.

**Personal metrics are computed twice, independently, same pattern as phase auto-completion below.** `painel.html` (banco de horas, calendário consolidado) and `gestor.html` (ocupação, "hoje", banco de horas per consultant) each have their own copy of the "owner OR linked collaborator, and only *my* slice of `participantes[]`" logic (`minhaFatia`/`souParticipanteDaVisita` in `painel.html`; `fatiaDoConsultor`/`souParticipanteDaVisita` in `gestor.html`). They're not shared code, so when the attribution rule changes, update both — same caveat as the phase-completion duplication.

## Treinamentos (módulo independente)

Modalidade própria, **fora** de B+P/MOVER e das `assessorias`: sem porte, prazos, etapas, carga 200/400/600, gate de planejamento ou relatório. Três tabelas novas (`supabase/schema.sql`, mesmo bloco em `supabase/migrations/2026-12-13_treinamentos.sql`): `treinamentos` (`owner_id` = instrutor responsável = quem criou, V1), `treinamento_instrutores` (instrutores *adicionais*) e `treinamento_aulas` (**uma linha por treinamento + data + instrutor**, plana e não JSONB de propósito, pra o futuro "Meu Dashboard" consultar por instrutor/empresa/dia/mês/ano). Telas: botão "+ Treinamento" no cabeçalho de `painel.html` (abre o modal de cadastro) e cada treinamento como **card na mesma grade das assessorias** (etiqueta TREINAMENTO, progresso = horas realizadas ÷ carga; "Abrir" para todos, "Editar" só do responsável e nunca do gestor; sem arquivar/apagar). Ordem da grade: itens em aberto por `created_at` decrescente (assessorias mantêm a ordem relativa de sempre), treinamentos concluídos/cancelados depois; a visão "Ver arquivadas" só tem assessorias. Não há mais seção/indicadores exclusivos de Treinamentos no painel (ficam para o "Meu Dashboard");  detalhes/equipe/planejamento/realização/conclusão em `treinamento.html`; regras puras em `js/treinamentos.js` (testes: `node --test tests/treinamentos.test.mjs`); formulário compartilhado em `js/treinamento-form.js`. Na UI do módulo usa-se "Instrutor", nunca "Consultor".

- **Carga (V1) = carga operacional de instrutores**: soma das horas de todos os instrutores (2 × 8h na mesma data = 16h). Não é a carga pedagógica de hora-aula. Planejado = só linhas `realizada = false`; Realizado = `horas_realizadas`; A planejar = `max(0, carga − planejado − realizado)`. Nunca a mesma hora conta nas duas.
- **Permissões (RLS)**: só o responsável escreve (cadastrar, editar, equipe, planejar, registrar realização de *todos* os instrutores, concluir). Instrutor vinculado e gestor só leem. Sem policy de DELETE em `treinamentos` (nunca apaga; `cancelado`/`concluido`). **Nenhuma FK do módulo é CASCADE** (todas `RESTRICT`): apagar a conta do responsável/instrutor ou o treinamento é recusado pelo banco enquanto houver histórico. **Aula realizada é totalmente imutável** (horas, deslocamentos, data, instrutor — trigger, vale até pra SQL Editor) e nunca é apagada; correção futura exige procedimento explícito e auditável (por isso não há "corrigir horas" na UI). Aula nunca muda de treinamento (remova a planejada e crie outra). `owner_id` não pode ser alterado (sem transferência na V1). Instrutor só sai da equipe sem aulas planejadas pendentes (trigger); aulas realizadas ficam, com `instrutor_nome` como snapshot. `instrutor_nome`/`responsavel_nome` vêm de triggers (nunca do cliente).
- **Calendário**: `painel.html` mostra só as linhas *do próprio usuário* (`instrutor_id = effectiveUserId`), com marcador próprio (quadradinho índigo) e categoria "TREINAMENTO". Treinamento **não** entra em banco de horas, ocupação, `gestor.html` nem nos indicadores de B+P/MOVER/Diagnósticos.
- **Melhorias futuras (fora da V1)**: integrar treinamentos a `consultor_ocupado_em()` (alerta de conflito de agenda — hoje não consulta treinamentos); permitir ao instrutor removido da equipe continuar vendo o próprio histórico; "Meu Dashboard" (ocupação, horas, deslocamento por instrutor/mês/ano).

## Meu Dashboard (`meu-dashboard.html`)

Cálculos puros em `js/meu-dashboard.js` (testes: `node --test tests/meu-dashboard.test.mjs`), gráficos SVG/HTML em `js/dash-charts.js` (os mesmos builders servem à tela e ao relatório impresso). Reusa `fatiaDaEntrada` e o novo `participaDaEntrada` de `js/planejamento.js` e `statusAtivo` de `js/treinamentos.js`. Sem migration e sem RLS nova: usa só leituras que a RLS já restringe ao próprio usuário (`assessorias` onde é dono + as vinculadas via `assessoria_colaboradores.colaborador_id`, `atividades_consultor` tipo diagnóstico, `compensacoes`, `treinamento_aulas` com `instrutor_id` = eu).

**Fontes de dados** (tudo vira uma lista plana de atendimentos, `montarAtendimentos`): realizado de B+P/MOVER = `assessorias.data.visitas[]` (minha fatia de `participantes[]`; sem `participantes` = 100% do dono); planejado = `visitasPlanejadas[]`; deslocamento = `deslocamentoHoras` da visita (participante recebe o valor integral); diagnóstico = `atividades_consultor` (`consolidado` = realizado, `ativo` = planejado, por `data_inicio`); treinamento = `treinamento_aulas` só das MINHAS linhas (planejado e realizado vivem na mesma linha, sem dupla contagem; horas operacionais do instrutor, nunca a carga do curso); compensação = `compensacoes` (`horas`, padrão 8). Prospecção não entra.

**Regras fixas**: 144h/mês = 100%, meta 80% = 115,2h; ocupação = horas de atendimento ÷ capacidade, **sem teto de 100%**; **deslocamento e compensação nunca entram na ocupação**; vários atendimentos no mesmo dia somam e mantêm a modalidade (não há conflito). **A entrada planejada de uma assessoria NÃO é apagada ao registrar a visita** — por isso o planejado de uma data só conta se não existir visita realizada naquela data na mesma assessoria (senão contaria em dobro). Planejamento só de assessoria ativa (arquivar tira o trabalho futuro; o realizado fica). Planejado com data passada e sem registro = "atrasado": aparece à parte e **não** entra nas horas comprometidas. Anual: "ocupação anual" = realizado ÷ (12×144h); o desempenho frente à meta só é medido nos meses *encerrados* (mês em curso e futuros são previsão).

**Banco de horas (modelo atual do sistema, nenhuma regra nova)**: gerado = deslocamento *realizado* das visitas de assessoria; compensado = `compensacoes`; treinamentos não geram banco. Saldo do mês = gerado − compensado do próprio mês; pendência em mês encerrado é só sinalizada — nada é zerado nem transportado. Saldo acumulado usa a fórmula do `painel.html` (`max(0, gerado − compensado)` do histórico inteiro). **Limitações**: `compensacoes` não diz de qual mês vem a hora compensada (por isso a conta é por mês de lançamento); o banco ignora deslocamento de treinamento e de diagnóstico por decisão anterior do módulo; o limite de 2h/dia só é *conferido* (aviso em dias acima disso), não imposto. Não há campo "Unidade": os relatórios mostram só a instituição fixa "SENAI-SP". O filtro de ano vai de 2026 até o ano atual + 5.

**Gestor × dashboard**: `gestor.html` soma TODO `visitasPlanejadas` do mês como "planejado", inclusive datas que já têm visita realizada (pode contar em dobro). O Meu Dashboard corrige isso só do lado dele; `gestor.html` não foi alterado — se os dois precisarem bater, ajustar o gestor (mesma ressalva de lógica duplicada do painel/gestor).

**Relatórios impressos**: `#relatorio` (montado só ao imprimir ou com `?relatorio=mensal|anual&ano=&mes=` para pré-visualizar) com `@page { size: A4 landscape; margin: 8mm }`; a caixa `.rel` tem 281×193mm fixos com `overflow:hidden` — o conteúdo é uma síntese (tabela limitada às maiores linhas + "outros"), nunca vira 2ª página. Verificação feita com Chrome headless (`--print-to-pdf`): 1 página, MediaBox A4 paisagem. O texto do resumo é gerado por regras (`resumoTextoMensal/Anual`), sem IA.

### Férias e capacidade ajustada (Meu Dashboard)

Tabela `indisponibilidades` (`supabase/migrations/2026-12-13_indisponibilidades.sql`, mesmo bloco no fim de `schema.sql`; verificação em `..._verificacao.sql`, 8 itens; teste do SQL em `tests/indisponibilidades_sql.test.mjs`, precisa de `@electric-sql/pglite` instalado fora do repo): `id`, `usuario_id` (FK `auth.users`, ON DELETE CASCADE como `compensacoes`), `tipo` (hoje só `'FERIAS'`; o check aceita ampliar), `data_inicio`/`data_fim` (DATE, fim **inclusivo**, `fim >= inicio`), `observacao` (≤500), `criado_em`/`atualizado_em`. RLS só `to authenticated` e só das PRÓPRIAS linhas (nem gestor lê); `anon` sem privilégio; trigger impede **sobreposição no mesmo usuário** (com `pg_advisory_xact_lock` por usuário contra corrida) e troca de dono — vale até para o SQL Editor.

**Férias NÃO são horas trabalhadas.** Só reduzem a capacidade; nunca somam em realizado/planejado/atendimento/deslocamento/banco/compensação. Fórmula (funções puras em `js/meu-dashboard.js`: `capacidadeDoMes`, `diasUteisNoIntervalo`, `validarPeriodoFerias`, `atendimentosEmFerias`, `proximasFerias`; `resumoMes/resumoAno` recebem `ferias` como último parâmetro): **capacidade ajustada = 144 × (dias úteis disponíveis ÷ dias úteis do mês)**, dias úteis = segunda a sexta, férias descontadas só nos dias úteis, cada dia uma vez só. **Feriados (nacionais, estaduais, municipais) NÃO são considerados** (limitação conhecida: não existe calendário de feriados nesta versão). Meta = 80% da capacidade ajustada. Capacidade 0 (todos os dias úteis em férias): ocupação **N/A** ("Sem capacidade disponível"), `atingiuMeta` = null, mês fora das contagens de meta/acumulado; atendimentos nesse período são mantidos e sinalizados. Anual: capacidade = soma das 12 ajustadas; `mesesAvaliados` = meses encerrados com capacidade. Nada é bloqueado: atendimento em dia de férias só gera aviso no dashboard. Referência semanal (36h/28,8h) é omitida em mês com férias (não há regra semanal). Relatórios usam as mesmas funções da tela (faixa "Férias no mês/ano" só quando há férias). O frontend degrada com aviso se a tabela não responder (capacidade cheia).

## Melhorias futuras (projeto)

- **MELHORIA FINAL — CALENDÁRIO MULTIPERÍODO** (prioridade FINAL: só depois do Meu Dashboard e dos relatórios; **não desenvolver antes**). Permitir atendimentos de manhã, tarde e noite, inclusive dois ou mais compromissos no mesmo dia; melhorar a visualização de múltiplos atendimentos e a navegação individual; avaliar a necessidade de horário de início e término; implementar alertas de sobreposição **somente depois** de definir regras explícitas. Hoje o calendário mostra um marcador por dia e o Meu Dashboard já soma vários atendimentos no mesmo dia sem tratá-los como conflito.
- Treinamentos: ver "Melhorias futuras (fora da V1)" na seção Treinamentos.

## Shared modules (`js/`)

- `supabase-client.js` — the single `sb` client instance, built from `window.SUPABASE_URL`/`SUPABASE_ANON_KEY` (set by `supabase-config.js`) and the UMD `js/vendor/supabase.js` script, both loaded as plain `<script>` tags before the page's module script.
- `session.js` — `requireSession()` (redirects to `login.html` if unauthenticated) and `logout()`. Called at the top of every module script on protected pages.
- `stage-template.js` — the business rules for a consultancy's 4-phase structure (`STAGE_DEFINITIONS`, `defaultState()`), the porte-based (ME/EPP/DEMAIS) hour allocation (`PORTE_HOURS`, `applyPorteHours`), the B+P deadline constants (`PRAZO_APONTAMENTO_DIAS`, `PRAZO_ENCERRAMENTO_DIAS`), and `computeFasePrevisoes()` which walks planned-but-not-yet-realized visits in date order to estimate when each phase will finish. Shared between `dashboard.html` and `gestor.html`.
- `calendar-utils.js` — pure date/calendar helpers (ISO date math done in UTC to avoid timezone drift), Brazilian national holiday calculation (fixed + Easter-relative, computed algorithmically rather than looked up), and the stable per-assessoria color palette used in consolidated calendar views.
- `action-panel.js` — a dependency-free slide-in side panel (`showActionPanel()`) used everywhere in place of the browser's `confirm()`/`prompt()`, for calendar click actions (log a visit, plan a visit, etc.).

## Data model

Almost all assessoria state lives in one JSONB column, `assessorias.data`, shaped as:

```
{ schemaVersion, totalPrevisto, etapas: [...], visitas: [...], visitasPlanejadas: [...], printSettings }
```

- `etapas` — the 4 phases (diagnóstico/implementação/resultados/encerramento), each with `prev`/`real` hours, `status`, and an `entregaveis` (deliverables) checklist.
- `visitas` — realized visits (`dataISO`, `horasNoDia`, ...).
- `visitasPlanejadas` — planned-but-not-yet-realized visits, consumed by `computeFasePrevisoes()` to project phase completion dates.

Both `visitas` and `visitasPlanejadas` entries can carry an optional `participantes: [{consultorId, nome, horas}]` array — who worked that date and how many hours each, when the assessoria has consultants linked via `assessoria_colaboradores` (see below). `nome` is a snapshot taken at the time, not a live join, so history stays accurate even if someone's profile name changes or they're later unlinked. The top-level `horasNoDia`/`horas` is always the assessoria-wide total (= `sum(participantes[].horas)` when the array is present) and every phase-consumption calculation (`computeFasePrevisoes`, `etapaSnapshots`, the timeline/archive/print report) reads only that total — `participantes` is a second, independent breakdown of the same total by person, never consulted by those. **Entries without `participantes` (all pre-existing data, and any assessoria with no linked consultants) are implicitly 100% the assessoria owner's** — every reader that cares about per-person attribution (personal calendar, banco de horas, gestor.html's per-consultant metrics) must apply that fallback explicitly; there's no migration that backfills it.

Everything else about an assessoria (owner, client company name, município, porte, active flag, contract/closure dates, ação educacional fields) is a plain relational column on `public.assessorias`, not inside the JSON blob — those columns exist specifically so RLS policies and cross-consultant queries (used by `gestor.html`) don't need to parse JSONB.

**Phase auto-completion is computed twice, independently.** `dashboard.html` has `aplicarConclusaoAutomatica()`, which marks a phase `'Concluído'` in the database once its required deliverables are done and `real >= prev` hours — but this write only happens when the consultant actually opens that specific assessoria, so the persisted `status` can lag behind reality. `gestor.html` never writes to the database, so instead of trusting the possibly-stale `status`, it recomputes the same condition on read via `etapaConcluidaEfetiva()`. When changing the completion rule, update both places, since they must agree without either one being the source of truth for the other's page.

## Visual language

`js/shared.css` holds the design tokens shared across pages (`--navy`, `--blue`, `--green`, `--amber`, `--danger`, `--purple`, `--comp`, `--card`, `--border`, `--muted`, `--shadow`, `--radius`). Established color convention: blue = planejado (planned), green = registrado/concluído (logged/completed), amber/red = alerta, purple = read-only viewer badge (`role-badge.readonly` in `dashboard.html`) and the "Aguardando cliente" visit status (waiting on the actual client company, unrelated to app access), `--comp`/`--compbg` = compensação de horas (a distinct violet, kept separate from `--purple` so the two meanings stay visually distinguishable). Follow this convention rather than introducing new colors for the same semantics.

`dashboard.html` does not link `js/shared.css` — it carries its own inline copy of the same `:root` tokens and several shared classes (`.field label`, `.badge`, etc.). When changing a shared token or class in `js/shared.css`, mirror the change in `dashboard.html`'s local `<style>` block too, or the pages will drift apart.
