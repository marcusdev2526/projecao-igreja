// Certificado próprio (autoassinado) para abrir o sistema em https:// na rede da igreja.
// O celular só libera o microfone (comando de voz) em endereço seguro. O certificado é criado
// aqui mesmo, sem programas extras, e refeito quando o IP do computador muda.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// ---- ASN.1 / DER mínimo
const len = (n) => (n < 128 ? Buffer.from([n]) : (() => { const b = []; while (n > 0) { b.unshift(n & 255); n >>= 8; } return Buffer.from([0x80 | b.length, ...b]); })());
const tlv = (tag, body) => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
const seq = (...a) => tlv(0x30, Buffer.concat(a));
const set = (...a) => tlv(0x31, Buffer.concat(a));
const int = (buf) => tlv(0x02, buf[0] & 0x80 ? Buffer.concat([Buffer.from([0]), buf]) : buf);
const oid = (s) => {
  const p = s.split('.').map(Number);
  const out = [40 * p[0] + p[1]];
  for (const v of p.slice(2)) { const b = [v & 127]; let x = v >> 7; while (x) { b.unshift((x & 127) | 128); x >>= 7; } out.push(...b); }
  return tlv(0x06, Buffer.from(out));
};
const NULL = Buffer.from([0x05, 0x00]);
const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
const time = (d) => {
  const z = (n) => String(n).padStart(2, '0');
  return tlv(0x17, Buffer.from(`${z(d.getUTCFullYear() % 100)}${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}Z`));
};
const bits = (buf) => tlv(0x03, Buffer.concat([Buffer.from([0]), buf]));
const octet = (buf) => tlv(0x04, buf);

function makeCert(ips, names) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const alg = seq(oid('1.2.840.113549.1.1.11'), NULL); // sha256WithRSAEncryption
  const name = seq(set(seq(oid('2.5.4.3'), utf8('Projecao ADPC'))), set(seq(oid('2.5.4.10'), utf8('Projecao ADPC'))));
  const now = new Date(Date.now() - 86400e3);
  const end = new Date(Date.now() + 820 * 86400e3);
  const ipBytes = (ip) => Buffer.from(ip.split('.').map(Number));
  const san = seq(...names.map((n) => tlv(0x82, Buffer.from(n))), ...ips.map((ip) => tlv(0x87, ipBytes(ip))));
  const exts = seq(
    seq(oid('2.5.29.17'), octet(san)),
    seq(oid('2.5.29.19'), octet(seq())),
    seq(oid('2.5.29.37'), octet(seq(oid('1.3.6.1.5.5.7.3.1')))),
    seq(oid('2.5.29.15'), tlv(0x01, Buffer.from([0xff])), octet(bits(Buffer.from([0xa0])))),
  );
  const tbs = seq(tlv(0xa0, int(Buffer.from([2]))), int(crypto.randomBytes(16)), alg, name, seq(time(now), time(end)), name, spki, tlv(0xa3, exts));
  const sig = crypto.sign('sha256', tbs, privateKey);
  const der = seq(tbs, alg, bits(sig));
  const cert = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert };
}

// devolve { key, cert } guardados em dados/https; refaz se mudou o IP ou se está perto de vencer
export function loadCert(dataDir, ips) {
  const dir = path.join(dataDir, 'https');
  const meta = path.join(dir, 'info.json');
  const want = [...new Set(['127.0.0.1', ...ips])].sort();
  try {
    const m = JSON.parse(fs.readFileSync(meta, 'utf8'));
    const ok = want.every((ip) => m.ips.includes(ip)) && Date.now() < m.until;
    if (ok) return { key: fs.readFileSync(path.join(dir, 'key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem')) };
  } catch {}
  const c = makeCert(want, ['localhost']);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'key.pem'), c.key, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, 'cert.pem'), c.cert);
  fs.writeFileSync(meta, JSON.stringify({ ips: want, until: Date.now() + 700 * 86400e3 }));
  return c;
}
