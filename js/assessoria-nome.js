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

// Devolve o novo `nome` a gravar, ou null para NÃO tocar no nome.
// `atual` = { nome, cliente_nome, programa } como estava no banco (programa
// vazio = B+P legado). Só troca quando a empresa mudou E o nome atual é
// exatamente o automático gerado a partir da empresa antiga.
export function nomeAposEdicao(atual, novoClienteNome) {
  const antigo = (atual.cliente_nome || '').trim();
  const novo = (novoClienteNome || '').trim();
  if (antigo === novo) return null;
  if ((atual.nome || '').trim() !== nomeAutomatico(atual.programa, antigo)) return null;
  return nomeAutomatico(atual.programa, novo);
}
