// Comando de voz (celular): entende frases em português e devolve o que fazer.
// O texto vem do microfone do próprio teclado do celular (funciona em qualquer rede) ou do
// reconhecimento de voz do navegador, quando ele deixa. Aqui é só interpretação — nada de internet.
import { parseRef } from './bible.js';

export const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/([a-z])[-–]([a-z])/g, '$1 $2').replace(/\bdois pontos\b/g, ':')
  .replace(/[“”"'!?;]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[.,]+$/, '').trim();

const UN = {
  zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10,
  onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezasseis: 16, dezessete: 17, dezoito: 18, dezenove: 19,
  vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90, cem: 100, cento: 100,
};
const ORD = { primeiro: 1, primeira: 1, segundo: 2, segunda: 2, terceiro: 3, terceira: 3, i: 1, ii: 2, iii: 3 };
// "vinte e três" → "23", "cento e dezenove" → "119"
export function wordsToNumbers(s) {
  const t = s.split(' ');
  const out = [];
  for (let i = 0; i < t.length; i++) {
    if (UN[t[i]] == null) { out.push(t[i]); continue; }
    let sum = UN[t[i]];
    let j = i + 1;
    while (t[j] === 'e' && UN[t[j + 1]] != null) { sum += UN[t[j + 1]]; j += 2; }
    out.push(String(sum));
    i = j - 1;
  }
  return out.join(' ');
}
const numIn = (s) => { const m = wordsToNumbers(s).match(/\d+/); return m ? +m[0] : null; };

// referência bíblica falada: "primeira coríntios treze versículo quatro", "salmo vinte e três", "joão 3 16"
export function bibleFrom(n) {
  let s = n.replace(/^(le|ler|leia|abre|abrir|abra|mostra|mostrar|projeta|projetar|vai (pra|para)|biblia|na biblia|o livro de|livro de)\s+/g, '');
  s = s.replace(/^(le|ler|leia|abre|abrir|mostra|projeta)\s+/, '');
  s = s.replace(/\b(primeiro|primeira|segundo|segunda|terceiro|terceira)\b/g, (w) => ORD[w]);
  s = wordsToNumbers(s)
    .replace(/\bdois pontos\b/g, ':')
    .replace(/\b(capitulo|cap|versiculos?|versos?|do|da|de)\b/g, ' ')
    .replace(/\s+a(o|te)?\s+(\d+)\s*$/, '-$2') // "versículo 1 ao 5"
    .replace(/\s+/g, ' ').trim();
  if (!/\d/.test(s)) return null;
  const r = parseRef(s);
  return r && r.chapter ? { book: r.book, chapter: r.chapter, verse: r.verse || 1 } : null;
}

const SECTIONS = [
  [/^(pre ?refrao|pre)$/, 'pre'], [/^(refrao|coro|chorus)$/, 'refrao'], [/^(ponte|bridge)$/, 'ponte'],
  [/^(verso|estrofe|parte|verse)$/, 'verso'], [/^(final|fim|finalizacao|tag|outro)$/, 'final'], [/^(intro|introducao|inicio|comeco)$/, 'intro'],
];
const LEAD = /^(ok |entao |por favor |agora |)(projeta|projetar|projete|coloca|colocar|coloque|poe|por|bota|botar|mostra|mostrar|abre|abrir|vai (pra|para)( o| a)?|ir (pra|para)( o| a)?|canta|cantar|cantar o|toca o|toque o)\s+/;
const SONG_LEAD = /^(o |a )?(louvor|musica|hino|cantico|cancao)\s+/;

// devolve { type, ... } — o celular executa
export function parseVoice(text) {
  const raw = String(text || '').trim();
  let n = norm(raw);
  if (!n) return null;
  n = n.replace(/^(ok|certo|tudo bem|beleza)\s+/, '');
  const has = (re) => re.test(n);

  if (has(/^(proximo|avanca|avancar|passa|passar|pode passar|segue|seguinte|next|vai|proxima)( slide| tela| parte| trecho)?$/)) return { type: 'next' };
  if (has(/^(volta|voltar|anterior|volta um|volta uma|back|retorna|voltar um)( slide| tela| parte| trecho)?$/)) return { type: 'prev' };
  if (has(/\b(proximo|seguinte|proxima) (louvor|item|musica|hino)\b/)) return { type: 'item', dir: 1 };
  if (has(/\b(louvor|item|musica|hino) (anterior|passado)\b/)) return { type: 'item', dir: -1 };
  if (has(/\btela preta\b|\bapaga(r)? (a )?tela\b|\bescurece(r)?\b|\bblackout\b/)) return { type: 'black' };
  if (has(/\bsem letra\b|\btira(r)? (a )?letra\b|\blimpa(r)? (a )?tela\b|\besconde(r)? (a )?letra\b/)) return { type: 'clear' };
  if (has(/^(mostra(r)? |coloca(r)? |poe |bota(r)? |)(a )?logo( da igreja)?$/)) return { type: 'logo' };
  if (has(/\bcartaz\b/)) return { type: 'base' };
  if (has(/\b(descongela|descongelar|solta(r)? (a )?tela|solta(r)?)$/)) return { type: 'freeze', value: false };
  if (has(/\b(congela|congelar|segura(r)? (a )?tela)\b/)) return { type: 'freeze', value: true };
  if (has(/\btela de espera\b|\bespera\b$/)) return { type: 'waiting' };
  if (has(/^(da |de )?(play|toca|tocar|inicia(r)?|comeca(r)?|solta o video|roda(r)?)( o)?( video| audio)?$/)) return { type: 'play' };
  if (has(/^(pausa|pausar|pause|para|parar|para o video|pausa o video)( o)?( video| audio)?$/)) return { type: 'pause' };
  if (has(/^(volta(r)? (o video )?(pro|para o) (comeco|inicio)|recomeca(r)?|do comeco)$/)) return { type: 'restart' };
  if (has(/^(so )?(em )?ingles$/)) return { type: 'mode', value: 'en' };
  if (has(/^(so )?(em )?portugues$/)) return { type: 'mode', value: 'pt' };
  if (has(/\b(bilingue|portugues e ingles|com ingles|com traducao|com a traducao)\b/)) return { type: 'mode', value: 'pt-en' };
  if (has(/\bletra simples\b/)) return { type: 'style', value: 'simples' };
  if (has(/\bletra (estilizada|grande|arte|com destaque)\b/)) return { type: 'style', value: 'arte' };

  let m = n.match(/^(?:vai (?:pro|pra|para o|para a)\s+|o |a )?(pre ?refrao|refrao|coro|ponte|verso|estrofe|parte|final|fim|tag|intro|introducao|inicio|comeco)(?: (\w+(?: e \w+)?))?$/);
  if (m) {
    const name = SECTIONS.find(([re]) => re.test(m[1]))?.[1];
    if (name) return { type: 'section', name, n: m[2] ? numIn(m[2]) : null };
  }
  m = n.match(/^(?:muda(?:r)? (?:o )?|troca(?:r)? (?:o )?|coloca(?:r)? (?:o )?|poe (?:o )?)?tema\s+(.+)$/);
  if (m) return { type: 'theme', q: m[1] };
  m = n.match(/^(?:projeta(?:r)? |coloca(?:r)? |mostra(?:r)? |toca(?:r)? |poe )?(?:o |a )?(video|imagem|foto|midia|audio)\s+(?:do |da |de )?(.+)$/);
  if (m) return { type: 'media', q: m[2], kind: m[1] === 'video' ? 'video' : m[1] === 'audio' ? 'audio' : /imagem|foto/.test(m[1]) ? 'image' : '' };
  m = n.match(/^(?:adiciona(?:r)?|acrescenta(?:r)?|poe|coloca(?:r)?|bota(?:r)?)\s+(?:no culto\s+)?(?:o |a )?(?:louvor |musica |hino )?(.+?)(?:\s+no culto)?$/);
  if (m && /\b(adiciona|acrescenta|no culto)\b/.test(n)) return { type: 'add', q: m[1].replace(/\s+no culto$/, '') };

  const lead = n.replace(LEAD, '');
  const songHint = SONG_LEAD.test(lead);
  const rest = lead.replace(SONG_LEAD, '');
  if (!songHint) { const b = bibleFrom(n); if (b) return { type: 'bible', ...b }; }
  return { type: 'song', q: rest || n, sure: songHint };
}

export const VOICE_EXAMPLES = ['Próximo', 'Refrão', 'Verso 2', 'Salmo 23', 'João 3 16', 'Louvor Santo És', 'Próximo louvor', 'Tela preta', 'Logo', 'Vídeo Santa Ceia', 'Tema aurora', 'Adiciona Santo És no culto'];
