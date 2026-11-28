// Pix "copia e cola" (BR Code estático, padrão do Banco Central) — funciona sem internet.
// Gera o texto que vira QR Code: qualquer app de banco lê e já preenche chave, nome e valor.
const f = (id, v) => id + String(v.length).padStart(2, '0') + v;
export const plain = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 .,\-/@+*]/g, '').replace(/\s+/g, ' ').trim();

export function crc16(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

// Descobre o tipo da chave quando a pessoa não escolheu
export function guessKeyType(k) {
  const s = String(k || '').trim();
  const d = s.replace(/\D/g, '');
  if (s.includes('@')) return 'email';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return 'aleatoria';
  if (s.startsWith('+') || /^\(?\d{2}\)?\s?9/.test(s) && d.length === 11 && /[()\s-]/.test(s)) return 'telefone';
  if (d.length === 14) return 'cnpj';
  if (d.length === 11) return d[2] === '9' ? 'telefone' : 'cpf';
  if (d.length === 10 || d.length === 12 || d.length === 13) return 'telefone';
  return 'aleatoria';
}

// Chave no formato que o Pix exige (telefone com +55, só números para CPF/CNPJ, e-mail minúsculo)
export function normalizeKey(k, type = guessKeyType(k)) {
  const s = String(k || '').trim();
  const d = s.replace(/\D/g, '');
  if (type === 'telefone') return '+' + (d.length >= 12 && d.startsWith('55') ? d : '55' + d);
  if (type === 'cpf' || type === 'cnpj') return d;
  if (type === 'email') return s.toLowerCase();
  return s;
}

export function formatKey(k, type = guessKeyType(k)) {
  const d = String(k || '').replace(/\D/g, '');
  if (type === 'telefone') { const n = d.length >= 12 && d.startsWith('55') ? d.slice(2) : d; return n.length === 11 ? `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}` : n.length === 10 ? `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}` : String(k).trim(); }
  if (type === 'cpf' && d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  if (type === 'cnpj' && d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return String(k || '').trim();
}

export function pixPayload({ key, keyType, name, city = 'MACAE', amount = 0, description = '', txid = '***' }) {
  const chave = normalizeKey(key, keyType || guessKeyType(key));
  if (!chave) throw new Error('Informe a chave Pix');
  let desc = plain(description);
  // o bloco da conta tem no máximo 99 caracteres: a descrição encolhe se precisar
  const base = f('00', 'br.gov.bcb.pix') + f('01', chave);
  const room = 99 - base.length - 4;
  desc = room > 0 ? desc.slice(0, room) : '';
  const mai = base + (desc ? f('02', desc) : '');
  if (mai.length > 99) throw new Error('Chave Pix longa demais');
  const nm = plain(name).slice(0, 25) || 'IGREJA';
  const ct = plain(city).toUpperCase().slice(0, 15) || 'MACAE';
  const val = +amount > 0 ? (+amount).toFixed(2) : '';
  const tx = (plain(txid).replace(/[^A-Za-z0-9*]/g, '') || '***').slice(0, 25);
  const body = f('00', '01') + f('26', mai) + f('52', '0000') + f('53', '986') + (val ? f('54', val) : '') + f('58', 'BR') + f('59', nm) + f('60', ct) + f('62', f('05', tx)) + '6304';
  return body + crc16(body);
}
