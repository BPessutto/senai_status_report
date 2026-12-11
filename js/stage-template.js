// Modelo padrão de fases e entregáveis usado em toda nova assessoria.
// Mantido igual ao Dashboard Projeto B+P — VR Painéis original.
export const PROJECT_SCHEMA_VERSION = 5;

export const STAGE_DEFINITIONS = [
  {
    id: 'T1', curto: 'Fase 01', nome: 'Fase 01 — Diagnóstico', prev: 20,
    entregaveis: [
      { id: 'T1-D1', item: '3.1', label: 'Descrição do Processo Produtivo', required: true, done: false },
      { id: 'T1-D2', item: '3.2', label: 'MFV — Estado Presente', required: true, done: false },
      { id: 'T1-D3', item: '3.3', label: 'Gerenciamento Diário', required: true, done: false },
      { id: 'T1-D4', item: '3.4', label: 'Medição Inicial — PHH', required: true, done: false },
      { id: 'T1-D5', item: '3.5', label: 'Fotos dos principais desperdícios', required: true, done: false }
    ]
  },
  {
    id: 'T2', curto: 'Fase 02', nome: 'Fase 02 — Implementação', prev: 70,
    entregaveis: [
      { id: 'T2-D1', item: '', label: 'MFV — Estado Futuro', required: true, note: 'Obrigatório para empresas DEMAIS; opcional para ME e EPP.', done: false },
      { id: 'T2-D2', item: '', label: 'Plano de Ação', required: true, done: false },
      { id: 'T2-F1', item: '3.8.1', label: 'MFV — Mapeamento do Fluxo de Valor', required: true, tool: true, locked: true, done: false },
      { id: 'T2-F2', item: '3.8.2', label: 'GD — Gerenciamento Diário', required: true, tool: true, locked: true, done: false }
    ]
  },
  {
    id: 'T3', curto: 'Fase 03', nome: 'Fase 03 — Resultados', prev: 18,
    entregaveis: [
      { id: 'T3-D1', item: '', label: 'Medição Final', required: true, done: false },
      { id: 'T3-D2', item: '', label: 'Cálculo do retorno financeiro', required: true, done: false },
      { id: 'T3-D3', item: '', label: 'Análise dos indicadores', required: true, done: false },
      { id: 'T3-D4', item: '', label: 'Análise do retorno do programa', required: true, done: false },
      { id: 'T3-D5', item: '', label: 'Conclusão', required: true, done: false }
    ]
  },
  {
    id: 'T4', curto: 'Fase 04', nome: 'Fase 04 — Encerramento', prev: 8,
    entregaveis: [
      { id: 'T4-D1', item: '', label: 'Coleta de assinaturas', required: true, done: false }
    ]
  }
];

// Carga horária de cada fase, conforme o porte da empresa (regra de negócio do B+P).
export const PORTE_HOURS = {
  ME:     { T1: 16, T2: 40, T3: 16, T4: 4 },
  EPP:    { T1: 16, T2: 64, T3: 18, T4: 8 },
  DEMAIS: { T1: 20, T2: 70, T3: 18, T4: 8 }
};

export const PORTE_LABELS = {
  ME: 'ME — Microempresa (76h)',
  EPP: 'EPP — Empresa de Pequeno Porte (106h)',
  DEMAIS: 'Demais portes (116h)'
};

// Reaplica a carga horária prevista de cada fase conforme o porte, sem tocar
// em entregáveis, visitas ou horas já realizadas. Usado na criação e também
// se o consultor corrigir o porte de uma assessoria já existente.
// Sem porte definido (null/vazio), zera a carga prevista em vez de "chutar"
// DEMAIS por baixo do pano — o consultor precisa escolher o porte de propósito.
export function applyPorteHours(data, porte) {
  const horas = PORTE_HOURS[porte] || null;
  const etapas = (data.etapas || []).map(e => ({
    ...e,
    prev: horas ? (horas[e.id] != null ? horas[e.id] : e.prev) : 0
  }));
  return {
    ...data,
    etapas,
    totalPrevisto: etapas.reduce((sum, e) => sum + Number(e.prev || 0), 0)
  };
}

// Prazos do B+P (regra de negócio), contados a partir do 1º apontamento de
// horas. Compartilhado entre o painel da assessoria e o painel gerencial.
export const PRAZO_APONTAMENTO_DIAS = 60;
export const PRAZO_ENCERRAMENTO_DIAS = 115; // 16 semanas (115 dias corridos)

// Percorre as visitas planejadas (ainda não realizadas) em ordem cronológica e vai
// "consumindo" as horas restantes de cada fase, na ordem das fases. Isso da, ao mesmo
// tempo: (a) uma previsão aproximada de quando cada fase deve terminar, e (b) qual fase
// cada visita planejada tende a avançar - sem precisar que o consultor marque a fase na
// hora de planejar.
// Para uma fase já concluída (horas reais >= previstas), acha a data da visita
// que fechou a conta - assim a fase concluída continua mostrando "quando",
// em vez de simplesmente não ter mais data nenhuma pra exibir.
function dataConclusaoRealizada(visitas, etapa){
  let acumulado = 0;
  for (const v of visitas) {
    const snap = v.etapaSnapshots && v.etapaSnapshots[etapa.id];
    const horas = snap ? Number(snap.horas || 0) : 0;
    if (horas > 0) {
      acumulado = Math.round((acumulado + horas) * 100) / 100;
      if (acumulado >= etapa.prev) return v.dataISO;
    }
  }
  return null;
}

export function computeFasePrevisoes(state){
  const realizadas = new Set(state.visitas.map(v => v.dataISO));
  const pendentes = state.visitasPlanejadas
    .filter(p => !realizadas.has(p.dataISO))
    .sort((a,b) => a.dataISO.localeCompare(b.dataISO));

  const porFase = [];
  const tagPorData = {};
  let idx = 0;
  let usadoNaEntradaAtual = 0;

  for (const etapa of state.etapas) {
    let faltam = Math.max(0, Math.round((etapa.prev - etapa.real) * 100) / 100);
    if (faltam <= 0) {
      porFase.push({ etapaId: etapa.id, status: 'concluida', dataPrevista: dataConclusaoRealizada(state.visitas, etapa) });
      continue;
    }
    let dataPrevista = null;
    while (faltam > 0 && idx < pendentes.length) {
      const entrada = pendentes[idx];
      if (tagPorData[entrada.dataISO] === undefined) tagPorData[entrada.dataISO] = etapa.id;
      const disponivel = Number(entrada.horas) - usadoNaEntradaAtual;
      if (disponivel <= faltam + 0.001) {
        faltam = Math.round((faltam - disponivel) * 100) / 100;
        usadoNaEntradaAtual = 0;
        dataPrevista = entrada.dataISO;
        idx++;
      } else {
        usadoNaEntradaAtual += faltam;
        dataPrevista = entrada.dataISO;
        faltam = 0;
      }
    }
    porFase.push({ etapaId: etapa.id, status: faltam > 0 ? 'insuficiente' : 'estimada', dataPrevista });
  }
  return { porFase, tagPorData };
}

export function defaultState(porte = null) {
  const etapas = STAGE_DEFINITIONS.map(def => ({
    id: def.id,
    curto: def.curto,
    nome: def.nome,
    prev: def.prev,
    real: 0,
    status: 'Não iniciado',
    entregaveis: def.entregaveis.map(d => {
      const item = { ...d, locked: false, done: false };
      // MFV Estado Futuro é obrigatório só para "DEMAIS"; opcional para ME e EPP.
      if (d.id === 'T2-D1') item.required = (porte === 'DEMAIS');
      return item;
    })
  }));
  const base = {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    totalPrevisto: etapas.reduce((sum, e) => sum + Number(e.prev || 0), 0),
    etapas,
    visitas: [],
    visitasPlanejadas: [],
    printSettings: { includeDeliverables: false }
  };
  return applyPorteHours(base, porte);
}

// ============================================================
// Programa MOVER Hands-On — 9 etapas operacionais T1–T9.
// ============================================================
// Config central por programa/modalidade, pra não espalhar as horas de cada
// etapa e as cargas contratadas em vários arquivos. BP aqui só referencia as
// constantes que já existem acima (não duplica STAGE_DEFINITIONS/PORTE_HOURS)
// — serve como um único ponto de consulta "programa -> config" pro gestor e
// relatórios filtrarem/agruparem por programa no futuro.
//
// ATENÇÃO: os ids T1–T9 do MOVER colidem de propósito com T1–T4 do B+P (o
// formato é o mesmo), mas o significado é outro. Qualquer regra do B+P
// amarrada a esses ids (ex.: ferramentas 3.8.x da T2 em dashboard.html) DEVE
// checar o programa antes — nunca só o id da etapa.

// Etapas T1–T9: horas fixas, exceto a T6 (Execução), que absorve o restante
// da carga contratada. Soma por modalidade: 90h fixas + T6 = 200/400/600h.
const MOVER_T6_POR_CARGA = { 200: 110, 400: 310, 600: 510 };

const MOVER_ETAPAS_BASE = [
  { id: 'T1', nome: 'Planejamento para Diagnóstico', prev: 4, entregaveis: [
    'Realizar reunião inicial com a empresa.',
    'Cronograma de atendimento.',
    'Time Kaizen.',
    'Família de produto.',
    'Termo de Abertura validado.',
    'RA Aba 1 — Dados Gerais preenchidos.'
  ] },
  { id: 'T2', nome: 'Diagnóstico', prev: 32, entregaveis: [
    'Alinhar os conceitos com a equipe.',
    'Realizar a caminhada pelo Gemba.',
    'Elaborar o Mapa do Fluxo de Valor do Estado Presente (MFV-EP).',
    'Validar o MFV-EP com a empresa.',
    'Avaliar os indicadores existentes.',
    'Documento explicativo para interpretação do MFV.',
    'RA 3.1 — Descrição do processo produtivo.',
    'RA 3.2 — MFV-EP (Estado Presente) inserido.',
    'RA 3.3 — Medições iniciais.',
    'RA 3.4 — Principais desperdícios encontrados.'
  ] },
  { id: 'T3', nome: 'Maturidade 4.0 — Medição Inicial', prev: 6, entregaveis: [
    'Aplicar a Avaliação de Maturidade 4.0.',
    'Inserir os dados no Relatório de Atendimento.',
    'Resultado e análise da Avaliação de Maturidade 4.0 inicial.',
    'RA Aba 6 — Avaliação de Maturidade 4.0 inicial.'
  ] },
  { id: 'T4', nome: 'Planejamento', prev: 4, entregaveis: [
    'Analisar o MFV do Estado Presente.',
    'Elaborar o MFV do Estado Futuro (Ideal).',
    'Validar o MFV futuro com o Time Kaizen.',
    'Mapa do Fluxo de Valor do Estado Futuro (MFV-EF).',
    'RA 3.5 — MFV-EF (Estado Futuro Ideal) inserido.'
  ] },
  { id: 'T5', nome: 'Plano de Ação', prev: 8, entregaveis: [
    'Plano de Ação estruturado.',
    'Cronograma de atividades e prioridades.',
    'RA 3.6 — Análise das ações a partir do MFV-EF.',
    'RA 3.7 — Ferramentas utilizadas (vertical + ferramenta).'
  ] },
  { id: 'T6', nome: 'Execução', prev: null /* por carga */, entregaveis: [
    'Plano de Ação atualizado.',
    'Cronograma de atividades e prioridades atualizado.',
    'RA 3.7.1',
    'RA 3.7.2',
    'RA 3.7.3',
    'RA 3.7.4',
    'RA 3.7.5',
    'RA 3.7.6',
    'RA 3.7.7'
  ] },
  { id: 'T7', nome: 'Monitoramento', prev: 24, entregaveis: [
    'Relatório de atividades concluídas, pendências e oportunidades de melhoria.',
    'Entregar e apresentar o Manual de Lean Manufacturing – Hands-On.',
    'RA 3.8 — Medições finais (mesmo escopo da inicial).',
    'RA 3.9 — Resultados conferidos.',
    'RA 3.9.1 a 3.9.6 — Análises dos resultados e memória de cálculo.'
  ] },
  { id: 'T8', nome: 'Maturidade 4.0 — Medição Final', prev: 4, entregaveis: [
    'Aplicar a Avaliação de Maturidade 4.0 final.',
    'Descrever o nível de Maturidade 4.0 alcançado.',
    'Resultado da avaliação final e análise comparativa com a medição inicial.',
    'RA Aba 6 — Avaliação de Maturidade 4.0 final e comparativo.'
  ] },
  { id: 'T9', nome: 'Encerramento', prev: 8, entregaveis: [
    'Consolidar o Relatório de Atendimento.',
    'Realizar a reunião de encerramento.',
    'Coletar as assinaturas necessárias.',
    'Relatório de Atendimento assinado e Termo de Encerramento.',
    'RA 8.1 — Etapas executadas e resultados obtidos.',
    'RA 8.2 a 8.4 — Sustentação, padrões e capacitações.',
    'RA 8.5 a 8.7 — Lições aprendidas, recomendações e conclusão.',
    'RA Abas 7 e 9 — Resultados e Termo de Encerramento conferidos.',
    'RA — Lista de verificação final do manual concluída.'
  ] }
];

function montarModalidadeMover(carga) {
  const etapas = MOVER_ETAPAS_BASE.map(def => ({
    id: def.id,
    curto: def.id,
    nome: `${def.id} — ${def.nome}`,
    prev: def.prev === null ? MOVER_T6_POR_CARGA[carga] : def.prev,
    entregaveis: def.entregaveis.map((label, i) => (
      // ids só precisam ser únicos dentro da assessoria; sufixo "-E" evita
      // qualquer confusão com os "-D" dos entregáveis do B+P.
      { id: `${def.id}-E${i + 1}`, item: '', label, required: true, done: false }
    ))
  }));
  return { totalPrevisto: etapas.reduce((s, e) => s + e.prev, 0), etapas };
}

// Modelo ANTERIOR do MOVER (macrofases F01–F04, sem entregáveis). Mantido só
// pra assessorias que já têm visitas realizadas apontadas nesses ids — ver
// moverTemDadosLegados(). Não é mais usado em assessorias novas.
const MOVER_LEGADO_ETAPAS = {
  200: [35, 120, 30, 15],
  400: [70, 240, 60, 30],
  600: [105, 360, 90, 45]
};
const MOVER_LEGADO_NOMES = [
  { id: 'F01', curto: 'Fase 01', nome: 'Fase 01 — Diagnóstico' },
  { id: 'F02', curto: 'Fase 02', nome: 'Fase 02 — Implementação' },
  { id: 'F03', curto: 'Fase 03', nome: 'Fase 03 — Resultados' },
  { id: 'F04', curto: 'Fase 04', nome: 'Fase 04 — Encerramento' }
];
function montarModalidadeMoverLegada(carga) {
  const horas = MOVER_LEGADO_ETAPAS[carga];
  return {
    totalPrevisto: carga,
    etapas: MOVER_LEGADO_NOMES.map((def, i) => ({ ...def, prev: horas[i] }))
  };
}

export const PROGRAM_CONFIG = {
  BP: {
    prazoDias: { apontamento: PRAZO_APONTAMENTO_DIAS, encerramento: PRAZO_ENCERRAMENTO_DIAS }
  },
  MOVER: {
    modalidades: {
      200: montarModalidadeMover(200),
      400: montarModalidadeMover(400),
      600: montarModalidadeMover(600)
    },
    // Só leitura de dados antigos (F01–F04). Mesmas cargas aceitas.
    modalidadesLegado: {
      200: montarModalidadeMoverLegada(200),
      400: montarModalidadeMoverLegada(400),
      600: montarModalidadeMoverLegada(600)
    }
  }
};

// Compatibilidade com assessorias MOVER antigas: se alguma visita REALIZADA
// já foi apontada em F01–F04, não há como saber em qual das T1–T9 aquelas
// horas cairiam — e redistribuí-las sem critério falsificaria o histórico.
// Nesse caso a assessoria continua no modelo F01–F04 (exatamente como antes).
// Sem nenhuma hora real nesses ids (assessoria nova, não configurada ou só
// com planejamento — que não guarda etapa), a migração pra T1–T9 é segura
// e acontece em memória, na leitura (ensureProjectSchema em dashboard.html).
export function moverTemDadosLegados(data) {
  const visitas = Array.isArray(data && data.visitas) ? data.visitas : [];
  return visitas.some(v => v && v.etapaSnapshots
    && Object.keys(v.etapaSnapshots).some(id => /^F0[1-4]$/.test(id)));
}

// carga_contratada inválida nunca deve cair de volta no B+P silenciosamente
// — por isso essa função lança erro em vez de devolver algo parecido com
// STAGE_DEFINITIONS. null/undefined é o único valor não-numérico aceito:
// representa "MOVER ainda não configurado" (a carga é escolhida depois,
// dentro da própria assessoria), e não passa pelo throw abaixo.
export function defaultStateMover(cargaContratada) {
  const naoConfigurado = cargaContratada === null || cargaContratada === undefined;
  const modalidade = naoConfigurado ? null : PROGRAM_CONFIG.MOVER.modalidades[cargaContratada];
  if (!naoConfigurado && !modalidade) {
    throw new Error(`Modalidade MOVER inválida: ${cargaContratada}. Valores aceitos: 200, 400, 600.`);
  }
  // Ids/nomes/entregáveis são idênticos nas três modalidades — pra "ainda
  // não configurado" usamos a 200 só como fonte desses campos, nunca das
  // horas (prev sai 0 em todas as etapas quando naoConfigurado).
  const etapasBase = (modalidade || PROGRAM_CONFIG.MOVER.modalidades[200]).etapas;
  const etapas = etapasBase.map(def => ({
    id: def.id,
    curto: def.curto,
    nome: def.nome,
    prev: naoConfigurado ? 0 : def.prev,
    real: 0,
    status: 'Não iniciado',
    entregaveis: def.entregaveis.map(d => ({ ...d, done: false }))
  }));
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    totalPrevisto: naoConfigurado ? 0 : modalidade.totalPrevisto,
    etapas,
    visitas: [],
    visitasPlanejadas: [],
    printSettings: { includeDeliverables: false }
  };
}
