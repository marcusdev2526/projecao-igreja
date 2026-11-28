// Busca por trecho da letra: tira os links do Letras.mus.br das páginas do buscador (DuckDuckGo e Bing)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { letrasLinksFromHtml, searchLyricsOnline } from '../server/urlimport.js';

const ddg = `<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.letras.mus.br%2Fnivea-soares%2Fnao-seremos-abalados%2F&amp;rut=x">Não Seremos Abalados - Nívea Soares - LETRAS.MUS.BR</a>
<a href="https://www.letras.mus.br/top-musicas/abc/">top</a>`;
const bing = `<li class="b_algo"><h2><a href="https://www.letras.mus.br/andre-valadao/nao-seremos-abalados/" h="ID">Não Seremos Abalados - André Valadão - LETRAS.MUS.BR</a></h2></li>
<a href="https://www.letras.mus.br/nivea-soares/nao-seremos-abalados/">dup</a>`;

test('extrai músicas do Letras.mus.br da página do buscador', () => {
  const a = letrasLinksFromHtml(ddg);
  assert.equal(a.length, 1);
  assert.equal(a[0].title, 'Não Seremos Abalados');
  assert.equal(a[0].artist, 'Nívea Soares');
  assert.equal(a[0].url, 'https://www.letras.mus.br/nivea-soares/nao-seremos-abalados/');
  const b = letrasLinksFromHtml(bing);
  assert.equal(b[0].artist, 'André Valadão');
});

test('trecho de letra (4+ palavras) também busca pela letra', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const body = url.includes('duckduckgo') ? ddg : url.includes('bing') ? bing : url.includes('sscdn') ? '{"response":{"docs":[]}}' : '{"data":[]}';
    return { ok: true, text: async () => body };
  };
  const r = await searchLyricsOnline('ainda que a figueira não floresça', { fetchImpl });
  assert.ok(calls.some((u) => u.includes('duckduckgo')));
  assert.deepEqual(r.map((x) => x.artist), ['Nívea Soares', 'André Valadão']);
  calls.length = 0;
  await searchLyricsOnline('abalados', { fetchImpl });
  assert.ok(!calls.some((u) => u.includes('duckduckgo')));
});
