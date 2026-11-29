import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNames, timerValue, fmtTime } from '../public/shared/widgets.js';
import { withAutoKeywords, setAutoKw, NO_AUTO_KW } from '../public/shared/enhance.js';
import { parseSong } from '../public/shared/parser.js';

test('sorteio: limpa a lista colada do WhatsApp/Telegram', () => {
  const t = '[29/11 10:02] Maria Silva: eu quero\n29/11/2026 10:05 - José: eu também\n1. João Pedro\n- Ana, Carlos, Bia\njoão pedro\nhttps://x.com\n\n';
  assert.deepEqual(parseNames(t), ['Maria Silva', 'José', 'João Pedro', 'Ana', 'Carlos', 'Bia']);
  assert.equal(parseNames('Ana\nana', { unique: false }).length, 2);
});

test('cronômetro: regressivo e progressivo', () => {
  assert.equal(timerValue({ mode: 'down', running: true, remaining: 60000, since: 1000 }, 31000), 30000);
  assert.equal(timerValue({ mode: 'down', running: true, remaining: 60000, since: 0 }, 99999), 0);
  assert.equal(timerValue({ mode: 'up', running: false, elapsed: 5000, since: 0 }, 99999), 5000);
  assert.equal(fmtTime(65000), '01:05');
  assert.equal(fmtTime(3725000), '1:02:05');
});

test('destaque: "Destaque: não" desliga o destaque automático do louvor', () => {
  const src = 'Grande É o Senhor\nArtista: X\n\nGrande é o Senhor e mui digno de louvor\nNa cidade do nosso Deus';
  assert.notEqual(withAutoKeywords(src, { title: 'Grande É o Senhor' }), src);
  const off = setAutoKw(src, false);
  assert.ok(NO_AUTO_KW.test(off));
  assert.equal(withAutoKeywords(off, { title: 'Grande É o Senhor' }), off);
  assert.equal(parseSong(off).sections.length, parseSong(src).sections.length); // a linha não vira letra
  assert.equal(setAutoKw(off, true), src);
});
