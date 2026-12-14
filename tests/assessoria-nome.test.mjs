import test from 'node:test';
import assert from 'node:assert/strict';
import { nomeAutomatico, nomeAposEdicao, prefixoDoPrograma } from '../js/assessoria-nome.js';

test('prefixos por programa', () => {
  assert.equal(prefixoDoPrograma('BP'), 'Brasil + Produtivo');
  assert.equal(prefixoDoPrograma(null), 'Brasil + Produtivo');
  assert.equal(prefixoDoPrograma('MOVER'), 'MOVER Hands-On');
});
test('B+P: trocar a empresa atualiza o título', () => {
  const a = { nome: 'Brasil + Produtivo - GENERICA', cliente_nome: 'GENERICA', programa: 'BP' };
  assert.equal(nomeAposEdicao(a, 'GENERICA 2'), 'Brasil + Produtivo - GENERICA 2');
});
test('B+P legado (programa nulo) mantém o prefixo B+P', () => {
  const a = { nome: 'Brasil + Produtivo - X', cliente_nome: 'X', programa: null };
  assert.equal(nomeAposEdicao(a, 'Y'), 'Brasil + Produtivo - Y');
});
test('MOVER: trocar a empresa mantém o prefixo MOVER', () => {
  const a = { nome: 'MOVER Hands-On - ACME', cliente_nome: 'ACME', programa: 'MOVER' };
  assert.equal(nomeAposEdicao(a, 'ACME Ltda'), 'MOVER Hands-On - ACME Ltda');
});
test('editar só município/proposta (empresa igual) não toca no nome', () => {
  const a = { nome: 'Brasil + Produtivo - GENERICA', cliente_nome: 'GENERICA', programa: 'BP' };
  assert.equal(nomeAposEdicao(a, 'GENERICA'), null);
  assert.equal(nomeAposEdicao(a, '  GENERICA '), null);
});
test('nome legado/personalizado nunca é sobrescrito', () => {
  assert.equal(nomeAposEdicao({ nome: 'Projeto Piloto VR', cliente_nome: 'GENERICA', programa: 'BP' }, 'Outra'), null);
  assert.equal(nomeAposEdicao({ nome: 'MOVER – HandsOn - ACME', cliente_nome: 'ACME', programa: 'MOVER' }, 'Outra'), null);
  // prefixo de outro programa não é "automático" deste
  assert.equal(nomeAposEdicao({ nome: 'Brasil + Produtivo - ACME', cliente_nome: 'ACME', programa: 'MOVER' }, 'Outra'), null);
});
test('empresa vazia antes/depois', () => {
  assert.equal(nomeAposEdicao({ nome: 'Brasil + Produtivo', cliente_nome: null, programa: 'BP' }, 'Nova'), 'Brasil + Produtivo - Nova');
  assert.equal(nomeAposEdicao({ nome: 'Brasil + Produtivo - A', cliente_nome: 'A', programa: 'BP' }, ''), 'Brasil + Produtivo');
  assert.equal(nomeAutomatico('MOVER', ''), 'MOVER Hands-On');
});
