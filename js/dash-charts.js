// Meu Dashboard — gráficos como funções puras que devolvem SVG/HTML (sem
// biblioteca, sem DOM). Os MESMOS builders servem à tela e ao relatório impresso:
// só mudam as dimensões. Cores seguem a convenção do app: verde = realizado,
// azul = planejado, âmbar = meta.
export const COR = {
  realizado: '#2e7d32', realizadoAcima: '#1b5e20', planejado: '#2f75b5', meta: '#b45309', capacidade: '#64748b', ferias: '#0f766e',
  deslocamento: '#475569', eixo: '#94a3b8', grade: '#e2e8f0', texto: '#1f2937', muted: '#64748b', alerta: '#b42318',
};
export const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const f1 = (n) => (Math.round(Number(n) * 10) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const passo = (max) => { const bruto = max / 4; const base = Math.pow(10, Math.floor(Math.log10(bruto || 1))); const m = [1, 2, 2.5, 5, 10].find(x => x * base >= bruto) || 10; return m * base; };

// itens: [{ rotulo, sub?, realizado, planejado, tom?: 'encerrado'|'atual'|'futuro', subCor? }]
// itens[].cap / itens[].meta (opcional): capacidade e meta DO ITEM (variam por mês quando há férias),
//        desenhadas como traços na largura de cada barra (cores em `corCapMeta`).
// itens[].marca (opcional): selo discreto sob o rótulo (ex.: 'férias').
// refs:  [{ valor, rotulo, cor }]   (linhas horizontais tracejadas, ex.: 144h e 115,2h)
export function barrasEmpilhadasSVG({ itens, refs = [], largura = 640, altura = 260, aria = 'Gráfico de barras', fonte = 11, mostrarValores = true, cores = {}, corCapMeta = null }) {
  const cR = cores.realizado || COR.realizado, cP = cores.planejado || COR.planejado;
  const temMarca = itens.some(i => i.marca);
  const mE = 38, mD = 62, mT = 18, mB = 44 + (temMarca ? 13 : 0);
  const w = largura - mE - mD, h = altura - mT - mB;
  const maxDados = Math.max(0, ...itens.map(i => (i.realizado || 0) + (i.planejado || 0)), ...refs.map(r => r.valor), ...itens.map(i => Math.max(i.cap || 0, i.meta || 0)));
  const p = passo(maxDados * 1.08 || 10), teto = Math.ceil((maxDados * 1.08 || 10) / p) * p;
  const y = (v) => mT + h - (v / teto) * h;
  const slot = w / Math.max(1, itens.length), bw = Math.min(46, slot * 0.62);
  let s = `<svg viewBox="0 0 ${largura} ${altura}" width="100%" role="img" aria-label="${esc(aria)}" style="display:block;max-width:100%;height:auto;font-family:inherit">`;
  for (let v = 0; v <= teto + 1e-9; v += p) {
    s += `<line x1="${mE}" x2="${mE + w}" y1="${y(v)}" y2="${y(v)}" stroke="${COR.grade}" stroke-width="1"/>`
      + `<text x="${mE - 6}" y="${y(v) + 3.5}" text-anchor="end" font-size="${fonte - 1}" fill="${COR.muted}">${f1(v)}</text>`;
  }
  itens.forEach((it, i) => {
    const cx = mE + slot * i + slot / 2, x = cx - bw / 2;
    const r = it.realizado || 0, pl = it.planejado || 0, opac = it.tom === 'futuro' ? 0.85 : 1;
    if (r > 0) s += `<rect x="${x}" y="${y(r)}" width="${bw}" height="${Math.max(0, y(0) - y(r))}" rx="2" fill="${cR}" opacity="${opac}"><title>${esc(it.rotulo)}: ${f1(r)}h realizadas</title></rect>`;
    if (pl > 0) s += `<rect x="${x}" y="${y(r + pl)}" width="${bw}" height="${Math.max(0, y(r) - y(r + pl))}" rx="2" fill="${cP}" opacity=".85"><title>${esc(it.rotulo)}: ${f1(pl)}h planejadas</title></rect>`;
    if (mostrarValores && (r > 0 || pl > 0)) {
      s += `<text x="${cx}" y="${y(r + pl) - 4}" text-anchor="middle" font-size="${fonte - 1}" font-weight="700" fill="${COR.texto}">${r > 0 ? f1(r) : ''}${pl > 0 ? `<tspan fill="${cP}">${r > 0 ? ' ' : ''}+${f1(pl)}</tspan>` : ''}</text>`;
    }
    if (corCapMeta) {
      const x1 = cx - slot / 2 + 2, x2 = cx + slot / 2 - 2;
      if (it.cap != null) s += `<line x1="${x1}" x2="${x2}" y1="${y(it.cap)}" y2="${y(it.cap)}" stroke="${corCapMeta.cap}" stroke-width="1.6" stroke-dasharray="5 3"><title>${esc(it.rotulo)}: capacidade ${f1(it.cap)}h</title></line>`;
      if (it.meta != null) s += `<line x1="${x1}" x2="${x2}" y1="${y(it.meta)}" y2="${y(it.meta)}" stroke="${corCapMeta.meta}" stroke-width="1.6" stroke-dasharray="5 3"><title>${esc(it.rotulo)}: meta ${f1(it.meta)}h</title></line>`;
    }
    s += `<text x="${cx}" y="${mT + h + 15}" text-anchor="middle" font-size="${fonte}" font-weight="700" fill="${it.tom === 'atual' ? COR.texto : COR.muted}">${esc(it.rotulo)}</text>`;
    if (it.marca) s += `<text x="${cx}" y="${mT + h + 42}" text-anchor="middle" font-size="${fonte - 2}" font-weight="700" fill="${COR.ferias}">${esc(it.marca)}</text>`;
    if (it.sub != null) s += `<text x="${cx}" y="${mT + h + 29}" text-anchor="middle" font-size="${fonte - 1.5}" font-weight="700" fill="${it.subCor || COR.muted}">${esc(it.sub)}</text>`;
  });
  refs.forEach(r => {
    s += `<line x1="${mE}" x2="${mE + w}" y1="${y(r.valor)}" y2="${y(r.valor)}" stroke="${r.cor}" stroke-width="1.6" stroke-dasharray="6 4"/>`
      + `<text x="${mE + w + 4}" y="${y(r.valor) + 3.5}" font-size="${fonte - 1.5}" font-weight="700" fill="${r.cor}">${esc(r.rotulo)}</text>`;
  });
  return s + `<line x1="${mE}" x2="${mE + w}" y1="${y(0)}" y2="${y(0)}" stroke="${COR.eixo}"/></svg>`;
}

// itens: [{ rotulo, horas, pct, extra }] — barras horizontais em HTML (rótulo, barra, valor)
export function barrasHorizontaisHTML({ itens, cor = COR.realizado, aria = 'Distribuição' }) {
  const max = Math.max(1, ...itens.map(i => i.horas));
  return `<div class="hbars" role="img" aria-label="${esc(aria)}">` + itens.map(i => `
    <div class="hbar">
      <div class="hbar-rot">${esc(i.rotulo)}</div>
      <div class="hbar-trilho"><div class="hbar-preench" style="width:${(i.horas / max * 100).toFixed(1)}%;background:${cor}"></div></div>
      <div class="hbar-val"><strong>${f1(i.horas)}h</strong> <span>${f1(i.pct)}%</span></div>
      <div class="hbar-extra">${esc(i.extra || '')}</div>
    </div>`).join('') + '</div>';
}
