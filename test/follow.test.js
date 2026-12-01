import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeFollower } from '../public/shared/follow.js';

const SLIDES = [
  'Deus prometeu com certeza / Chuvas de graça mandar',
  'Ele nos dá fortaleza / E ricas bênçãos sem par',
  'Chuvas de graça, / Chuvas pedimos, Senhor',
  'Manda-nos chuvas constantes / Chuvas do Consolador',
  'Cristo nos tem concedido / O Santo Consolador',
];
// canta a frase palavra por palavra (como o reconhecimento entrega: texto crescendo)
function sing(f, text, id, t0, errors = {}) {
  const ws = text.split(' ').map((w) => errors[w] ?? w);
  const moves = [];
  let t = t0;
  for (let i = 1; i <= ws.length; i++) {
    t += 350;
    const r = f.hear(ws.slice(0, i).join(' '), id, t);
    if (r.type === 'move') moves.push({ at: i, to: r.to, why: r.why });
  }
  return { moves, t };
}

test('passa perto do fim de cada trecho, cantando seguido numa frase só', () => {
  const f = makeFollower();
  f.setSlides(SLIDES, 0);
  const song = SLIDES.map((s) => s.replace(/[/,]/g, '')).join(' ').replace(/\s+/g, ' ');
  const { moves } = sing(f, song, 'u1', 0);
  assert.deepEqual(moves.map((m) => m.to), [1, 2, 3, 4]);
  // passou antes de terminar o trecho (antecipa), não no começo
  assert.ok(moves[0].at >= 5 && moves[0].at <= 8, 'primeiro passou na palavra ' + moves[0].at);
});

test('aguenta erros do reconhecimento', () => {
  const f = makeFollower();
  f.setSlides(SLIDES, 0);
  const { moves } = sing(f, 'Deus prometeu com certesa chuva de grassa mandar', 'u1', 0, {});
  assert.equal(moves.length, 1);
  assert.equal(moves[0].to, 1);
});

test('não passa com palavras soltas ou de outra música', () => {
  const f = makeFollower();
  f.setSlides(SLIDES, 0);
  const { moves } = sing(f, 'aleluia aleluia glória a Deus santo santo', 'u1', 0);
  assert.equal(moves.length, 0);
});

test('se o operador passou na mão, continua do novo ponto', () => {
  const f = makeFollower();
  f.setSlides(SLIDES, 0);
  f.hear('Deus prometeu', 'u1', 100);
  f.setIndex(2);
  const { moves } = sing(f, 'Chuvas de graça chuvas pedimos Senhor', 'u2', 5000);
  assert.deepEqual(moves.map((m) => m.to), [3]);
});

test('pula quando já começou o próximo (reconhecimento atrasado)', () => {
  const f = makeFollower();
  f.setSlides(SLIDES, 0);
  const { moves } = sing(f, 'Deus prometeu Ele nos dá fortaleza', 'u1', 0);
  assert.equal(moves[0].to, 1);
});
