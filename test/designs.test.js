import { test } from 'node:test';
import assert from 'node:assert/strict';
import { designFromText, randomDesign, PRESETS, GENERATORS } from '../public/shared/designs.js';

const TYPES = GENERATORS.map((g) => g[0]);
test('descrição vira camadas com tipos válidos', () => {
  const l = designFromText('fogo com raios de luz e nomes de Deus em arco');
  assert.ok(l.some((x) => x.type === 'fluido'));
  assert.ok(l.some((x) => x.type === 'raios'));
  assert.ok(l.some((x) => x.type === 'nomes' && x.shape === 'arco'));
  l.forEach((x) => assert.ok(TYPES.includes(x.type)));
});
test('cruz de nomes e cores pela descrição', () => {
  const l = designFromText('nomes formando uma cruz vermelha');
  assert.equal(l.find((x) => x.type === 'nomes').shape, 'cruz');
  assert.deepEqual(l.find((x) => x.type === 'nomes').colors, ['#100003', '#6e0a1c', '#e0344a', '#ffd0d6']);
});
test('modelos e aleatório geram camadas', () => {
  for (const [, f] of PRESETS) { const l = f(); assert.ok(l.length >= 2); l.forEach((x) => assert.ok(TYPES.includes(x.type) && x.id)); }
  assert.ok(randomDesign().length >= 2);
});
