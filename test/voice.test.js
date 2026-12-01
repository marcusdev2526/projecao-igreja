import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVoice } from '../public/shared/voice.js';

const t = (s) => parseVoice(s);
test('comandos de navegação e telão', () => {
  assert.equal(t('Próximo.').type, 'next');
  assert.equal(t('volta').type, 'prev');
  assert.equal(t('tela preta').type, 'black');
  assert.equal(t('mostra a logo').type, 'logo');
  assert.deepEqual(t('próximo louvor'), { type: 'item', dir: 1 });
  assert.deepEqual(t('congela'), { type: 'freeze', value: true });
});
test('partes do louvor', () => {
  assert.deepEqual(t('Refrão'), { type: 'section', name: 'refrao', n: null });
  assert.deepEqual(t('vai pro verso dois'), { type: 'section', name: 'verso', n: 2 });
  assert.equal(t('pré-refrão').name, 'pre');
});
test('Bíblia falada', () => {
  assert.deepEqual(t('Salmo vinte e três'), { type: 'bible', book: 19, chapter: 23, verse: 1 });
  assert.deepEqual(t('João três dezesseis'), { type: 'bible', book: 43, chapter: 3, verse: 16 });
  assert.deepEqual(t('primeira coríntios treze versículo quatro'), { type: 'bible', book: 46, chapter: 13, verse: 4 });
  assert.deepEqual(t('apocalipse 22 dois pontos 21'), { type: 'bible', book: 66, chapter: 22, verse: 21 });
  assert.deepEqual(t('Salmos cento e dezenove versículo cento e cinco'), { type: 'bible', book: 19, chapter: 119, verse: 105 });
});
test('louvores, mídia e tema', () => {
  assert.deepEqual(t('Louvor Santo És'), { type: 'song', q: 'santo es', sure: true });
  assert.equal(t('Um dia ao teu lado').type, 'song');
  assert.deepEqual(t('adiciona santo és no culto'), { type: 'add', q: 'santo es' });
  assert.equal(t('vídeo santa ceia').q, 'santa ceia');
  assert.equal(t('tema aurora azul').q, 'aurora azul');
});
