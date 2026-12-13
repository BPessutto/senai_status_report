// Formulário de cadastro/edição de Treinamento (modal), compartilhado entre
// painel.html (novo) e treinamento.html (editar). Cria o próprio DOM e CSS
// (prefixo "trf-") pra não depender de nenhuma página. Só grava na tabela
// public.treinamentos; o responsável (owner_id) é sempre quem cria — campo fixo.
import { STATUS_TREINAMENTO, validarTreinamento, parseHoras } from './treinamentos.js';

let estiloInjetado = false;
function injetarEstilo() {
  if (estiloInjetado) return;
  estiloInjetado = true;
  const st = document.createElement('style');
  st.textContent = `
    .trf-backdrop{position:fixed;inset:0;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;padding:16px;z-index:60}
    .trf-box{background:#fff;border-radius:12px;padding:20px;max-width:480px;width:100%;max-height:92vh;overflow-y:auto;font-family:"Segoe UI",Arial,sans-serif}
    .trf-box h2{margin:0 0 14px;font-size:15px;color:#17365d}
    .trf-row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
    .trf-box .field{margin-bottom:12px}
    .trf-box .field input[readonly]{background:#f4f7fb;color:#475569}
    .trf-erro{font-size:11.5px;color:#b42318;font-weight:700;margin-top:4px}
    .trf-msg{font-size:12.5px;color:#b42318;font-weight:700;margin:6px 0 0;min-height:16px}
    .trf-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:8px}
    .trf-dica{font-size:12px;color:#64748b;margin-top:4px;line-height:1.4}
    @media(max-width:480px){.trf-row{grid-template-columns:1fr;gap:0}}
  `;
  document.head.appendChild(st);
}

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// opcoes: { sb, userId, responsavelNome, treinamento?, empresasSugeridas? }
// Resolve com a linha salva (select * do insert/update) ou null se cancelado.
export function abrirFormTreinamento({ sb, userId, responsavelNome, treinamento, empresasSugeridas = [] }) {
  injetarEstilo();
  const edicao = Boolean(treinamento);
  const t = treinamento || {};
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'trf-backdrop';
    // Edição: o status "Concluído" só se muda pelo botão "Concluir treinamento"
    // (que mostra as pendências antes) — aqui ele aparece só como valor atual.
    const statusOpts = STATUS_TREINAMENTO
      .filter(s => s.id !== 'concluido' || t.status === 'concluido')
      .map(s => `<option value="${s.id}" ${s.id === (t.status || 'planejado') ? 'selected' : ''} ${s.id === 'concluido' ? 'disabled' : ''}>${s.label}</option>`).join('');
    backdrop.innerHTML = `
      <div class="trf-box" role="dialog" aria-modal="true" aria-labelledby="trf-titulo">
        <h2 id="trf-titulo">${edicao ? 'Editar treinamento' : 'Novo treinamento'}</h2>
        <form id="trf-form" novalidate>
          <div class="field">
            <label for="trf-empresa">Empresa / Cliente</label>
            <input type="text" id="trf-empresa" list="trf-empresas" value="${esc(t.empresa_nome)}" placeholder="Ex.: XPTO Indústria Ltda." autocomplete="off">
            <datalist id="trf-empresas">${empresasSugeridas.map(e => `<option value="${esc(e)}"></option>`).join('')}</datalist>
            <div class="trf-erro" data-erro="empresa"></div>
          </div>
          <div class="field">
            <label for="trf-nome">Nome do treinamento</label>
            <input type="text" id="trf-nome" value="${esc(t.nome)}" placeholder="Ex.: Fundamentos Lean Manufacturing">
            <div class="trf-erro" data-erro="nome"></div>
          </div>
          <div class="trf-row">
            <div class="field">
              <label for="trf-carga">Carga horária (h)</label>
              <input type="number" id="trf-carga" min="0.5" step="0.5" value="${t.carga_horaria != null ? esc(t.carga_horaria) : ''}" placeholder="Ex.: 16">
              <div class="trf-erro" data-erro="carga"></div>
            </div>
            <div class="field">
              <label for="trf-proposta">Proposta</label>
              <input type="text" id="trf-proposta" value="${esc(t.proposta)}" placeholder="Ex.: 186/2026">
            </div>
          </div>
          <div class="trf-row">
            <div class="field">
              <label for="trf-inicio">Data inicial</label>
              <input type="date" id="trf-inicio" value="${esc(t.data_inicio)}">
            </div>
            <div class="field">
              <label for="trf-fim">Data final (opcional)</label>
              <input type="date" id="trf-fim" value="${esc(t.data_fim)}">
              <div class="trf-erro" data-erro="dataFim"></div>
            </div>
          </div>
          <div class="field">
            <label for="trf-instrutor">Instrutor</label>
            <input type="text" id="trf-instrutor" value="${esc(edicao ? (t.responsavel_nome || responsavelNome) : responsavelNome)}" readonly>
            <div class="trf-dica">Responsável pelo treinamento. Outros instrutores podem ser adicionados depois de criá-lo.</div>
          </div>
          ${edicao ? `<div class="field">
            <label for="trf-status">Status</label>
            <select id="trf-status">${statusOpts}</select>
          </div>` : ''}
          <div class="field">
            <label for="trf-obs">Observações (opcional)</label>
            <textarea id="trf-obs" rows="3">${esc(t.observacoes)}</textarea>
          </div>
          <div class="trf-msg" id="trf-msg" role="alert"></div>
          <div class="trf-actions">
            <button type="button" class="btn" id="trf-cancelar" style="border:1px solid #d9e2ec">Cancelar</button>
            <button type="submit" class="btn btn-primary" id="trf-salvar">${edicao ? 'Salvar alterações' : 'Salvar treinamento'}</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(backdrop);
    const $ = (id) => backdrop.querySelector('#' + id);
    const fechar = (valor) => { document.removeEventListener('keydown', onKey); backdrop.remove(); resolve(valor); };
    const onKey = (ev) => { if (ev.key === 'Escape') fechar(null); };
    document.addEventListener('keydown', onKey);
    $('trf-cancelar').addEventListener('click', () => fechar(null));
    backdrop.addEventListener('mousedown', (ev) => { if (ev.target === backdrop) fechar(null); });
    $('trf-empresa').focus();

    $('trf-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const dados = {
        empresa: $('trf-empresa').value, nome: $('trf-nome').value, carga: $('trf-carga').value,
        dataInicio: $('trf-inicio').value, dataFim: $('trf-fim').value,
      };
      const v = validarTreinamento(dados);
      backdrop.querySelectorAll('[data-erro]').forEach(el => { el.textContent = v.erros[el.dataset.erro] || ''; });
      $('trf-msg').textContent = '';
      if (!v.ok) return;
      const payload = {
        empresa_nome: dados.empresa.trim(),
        nome: dados.nome.trim(),
        carga_horaria: parseHoras(dados.carga),
        data_inicio: dados.dataInicio || null,
        data_fim: dados.dataFim || null,
        proposta: $('trf-proposta').value.trim() || null,
        observacoes: $('trf-obs').value.trim() || null,
      };
      if (edicao) payload.status = $('trf-status').value;
      const btn = $('trf-salvar');
      btn.disabled = true;
      const q = edicao
        ? sb.from('treinamentos').update(payload).eq('id', t.id)
        : sb.from('treinamentos').insert({ ...payload, owner_id: userId });
      const { data, error } = await q.select().single();
      btn.disabled = false;
      if (error) { $('trf-msg').textContent = 'Não foi possível salvar: ' + error.message; return; }
      fechar(data);
    });
  });
}
