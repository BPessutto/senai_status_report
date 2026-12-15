// Título automático da assessoria (coluna `nome`), sem DOM — usado por
// painel.html na criação e na edição. `nome` é diferente de `cliente_nome`:
// o título é "<prefixo do programa> - <empresa>" e só é regenerado se o nome
// atual FOR o automático da empresa antiga; nome personalizado/legado nunca
// é sobrescrito.

export function prefixoDoPrograma(programa) {
  return programa === 'MOVER' ? 'MOVER Hands-On' : 'Brasil + Produtivo';
}

export function nomeAutomatico(programa, clienteNome) {
  const prefixo = prefixoDoPrograma(programa);
  const c = (clienteNome || '').trim();
  return c ? `${prefixo} - ${c}` : prefixo;
}

// Título no FORMATO automático do programa: exatamente o prefixo ("Brasil +
// Produtivo") ou "<prefixo> - <qualquer empresa>". Reconhece também o título
// que ficou para trás depois de uma troca de empresa feita antes de existir a
// sincronização (ex.: "Brasil + Produtivo - GENERICA" com cliente_nome já
// trocado). Nomes fora desse formato (legados como "MOVER – HandsOn - X" ou
// personalizados) NÃO são automáticos.
export function ehNomeAutomatico(programa, nome) {
  const n = (nome || '').trim();
  const prefixo = prefixoDoPrograma(programa);
  return n === prefixo || n.startsWith(prefixo + ' - ');
}

// Devolve o novo `nome` a gravar, ou null para NÃO tocar no nome.
// `atual` = { nome, cliente_nome, programa } como estava no banco (programa
// vazio = B+P legado). Só age quando a empresa mudou nesta edição e o nome
// atual está no formato automático do programa; editar só município/proposta
// nunca renomeia. O prefixo vem do programa gravado (sem conversão B+P/MOVER).
export function nomeAposEdicao(atual, novoClienteNome) {
  const antigo = (atual.cliente_nome || '').trim();
  const novo = (novoClienteNome || '').trim();
  if (antigo === novo) return null;
  if (!ehNomeAutomatico(atual.programa, atual.nome)) return null;
  const esperado = nomeAutomatico(atual.programa, novo);
  return (atual.nome || '').trim() === esperado ? null : esperado;
}
