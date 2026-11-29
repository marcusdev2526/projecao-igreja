import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksEnglish, englishFromTitle, findOfficialEnglish } from '../server/english.js';
import { fetchOnlineResult, searchLyricsOnline } from '../server/urlimport.js';

const EN = 'Here I am\nDown on my knees again\nSurrendering all\nSurrendering all\n\nFind me here\nLord as You draw me near\nDesperate for You\nI\'m desperate for You\n\nI surrender\nI surrender\nI want to know You more\nI want to know You more';
const PT = 'Eis-me aqui\nProstrado outra vez\nPra tudo entregar\nPra tudo entregar\n\nLeva-me\nPerto de Ti Senhor\nSacia meu ser\nSacia meu ser\n\nEu me rendo\nEu me rendo\nPra conhecer-Te mais';
const res = (body, status = 200) => ({ ok: status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)), json: async () => body });

test('inglês: reconhece letra e título em inglês', () => {
  assert.equal(looksEnglish(EN), true);
  assert.equal(looksEnglish(PT), false);
  assert.equal(englishFromTitle('Eu Me Rendo (I Surrender)'), 'I Surrender');
  assert.equal(englishFromTitle('Eu Me Rendo (Ao Vivo)'), null);
  assert.equal(englishFromTitle('Santo (Parte 2 do louvor)'), null);
});

test('inglês oficial: acha a original pelo nome entre parênteses (sem IA)', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('lrclib.net/api/search')) return res([{ id: 1, trackName: 'I Surrender', artistName: 'Hillsong Worship', plainLyrics: EN }, { id: 2, trackName: 'I Surrender', artistName: 'Outro', plainLyrics: 'Eu me rendo a ti senhor de todo o meu coração para sempre amém sim eu me rendo' }]);
    return res('', 404);
  };
  const f = await findOfficialEnglish({ title: 'Eu Me Rendo (I Surrender)', artist: 'Hillsong em Português', fetchImpl });
  assert.equal(f.title, 'I Surrender');
  assert.equal(f.from, 'lrclib.net');
  assert.ok(f.lyrics.includes('I surrender'));
  // sem parênteses e sem chave da IA: não inventa
  assert.equal(await findOfficialEnglish({ title: 'Eu Me Rendo', artist: 'X', fetchImpl }), null);
});

test('site recusou (403): baixa a mesma música do LRCLIB', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('letras.mus.br')) return res('Forbidden', 403);
    if (url.includes('lrclib.net/api/search')) return res([{ id: 7, trackName: 'Eu Me Rendo', artistName: 'Ministério Zoe', plainLyrics: PT }]);
    return res('', 404);
  };
  const src = await fetchOnlineResult('https://www.letras.mus.br/ministerio-zoe/eu-me-rendo/', { fetchImpl, title: 'Eu Me Rendo', artist: 'Ministério Zoe' });
  assert.ok(src.startsWith('Eu Me Rendo\nArtista: Ministério Zoe'));
  assert.ok(src.includes('Pra conhecer-Te mais'));
  const r = await searchLyricsOnline('eu me rendo', { fetchImpl });
  assert.ok(r.some((x) => x.url === 'lrclib:7' && x.source === 'LRCLIB'));
});
