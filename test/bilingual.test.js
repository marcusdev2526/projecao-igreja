import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from '../public/shared/parser.js';

const pairs = (src) => parseSong(src).sections.flatMap((s) => s.lines.map((l) => [l.pt, l.en]));

test('linha sim, linha não (português e inglês alternados)', () => {
  const p = pairs(`Santo pra sempre
[Verso 1]
As muitas gerações
A thousand generations
Rendidas em louvor
Falling down in worship`);
  assert.deepEqual(p, [['As muitas gerações', 'A thousand generations'], ['Rendidas em louvor', 'Falling down in worship']]);
});

test('tradução inteira depois, com marca "Inglês"', () => {
  const src = `Santo pra sempre
[Verso 1]
As muitas gerações
Rendidas em louvor
[Refrão]
Santo pra sempre
Exaltado és

Inglês
[Verse 1]
A thousand generations
Falling down in worship
[Chorus]
Holy forever
You will be`;
  const s = parseSong(src);
  assert.equal(s.sections.length, 2);
  assert.deepEqual(pairs(src), [['As muitas gerações', 'A thousand generations'], ['Rendidas em louvor', 'Falling down in worship'], ['Santo pra sempre', 'Holy forever'], ['Exaltado és', 'You will be']]);
  assert.ok(s.hasEn);
});

test('título "… - Inglês" no lugar da tradução é ignorado', () => {
  const p = pairs(`Santo pra sempre
As muitas gerações
| Santo pra sempre - Ingles
Rendidas em louvor
| Surrendered in worship`);
  assert.deepEqual(p, [['As muitas gerações', ''], ['Rendidas em louvor', 'Surrendered in worship']]);
});

test('louvor em português com um refrão cantado em inglês continua igual', () => {
  const src = `Teste
[Verso 1]
Eu te louvo meu Senhor
Pra sempre cantarei
[Refrão]
Holy holy is the Lord
You are worthy of it all
[Verso 2]
Tua graça me alcançou
Teu amor me libertou`;
  const s = parseSong(src);
  assert.equal(s.sections.length, 3);
  assert.equal(s.hasEn, false);
});

test('louvor normal não muda', () => {
  const s = parseSong(`Chuva de Graça
Deus prometeu com certeza
Chuvas de graça mandar
Ele nos dá fortaleza
E ricas bênçãos sem par`);
  assert.equal(s.hasEn, false);
  assert.equal(s.sections[0].lines.length, 4);
});

test('"Yahweh" entre as linhas não vira tradução', () => {
  const s = parseSong(`Teste
Tu és santo
Yahweh
Tu és digno
Yahweh`);
  assert.equal(s.hasEn, false);
  assert.equal(s.sections[0].lines.length, 4);
});
