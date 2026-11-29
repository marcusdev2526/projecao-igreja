import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { exportThemes, importThemes } from '../server/themepack.js';

const EXT = { jpg: 'image', png: 'image', mp4: 'video' };

test('temas em lote: exporta .zip com a mídia e importa em outro computador', () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-'));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-'));
  fs.writeFileSync(path.join(a, 'fundo.jpg'), 'JPG');
  fs.writeFileSync(path.join(a, 'logo.png'), 'PNG');
  const themes = [
    { id: 'tema-a1', name: 'Congresso', custom: true, bg: { type: 'image', media: '/media/fundo.jpg' }, logo: { media: '/media/logo.png' }, clearLogo: true },
    { id: 'tema-b2', name: 'Santa Ceia', custom: true, bg: { type: 'color', color: '#300' }, text: { fg: '#fff' } },
  ];
  const buf = exportThemes(themes, a);
  const names = new AdmZip(buf).getEntries().map((e) => e.entryName).sort();
  assert.deepEqual(names, ['midia/fundo.jpg', 'midia/logo.png', 'temas.json']);
  // no outro computador já existe um fundo.jpg diferente: a mídia ganha outro nome
  fs.writeFileSync(path.join(b, 'fundo.jpg'), 'OUTRO ARQUIVO');
  const got = importThemes(buf, 'temas.zip', { mediaDir: b, mediaExt: EXT, existingIds: new Set(['tema-b2']) });
  assert.equal(got.length, 2);
  assert.equal(got[0].id, 'tema-a1');
  assert.equal(got[1].id, undefined); // id já existia: vira um tema novo
  assert.equal(got[0].clearLogo, true);
  assert.equal(got[0].logo.media, '/media/logo.png');
  assert.notEqual(got[0].bg.media, '/media/fundo.jpg');
  assert.equal(fs.readFileSync(path.join(b, decodeURIComponent(got[0].bg.media.slice(7))), 'utf8'), 'JPG');
  assert.equal(fs.readFileSync(path.join(b, 'logo.png'), 'utf8'), 'PNG');
  // .json solto também serve; arquivo sem tema dá erro claro
  assert.equal(importThemes(Buffer.from(JSON.stringify(themes[1])), 'santa-ceia.json', { mediaDir: b, mediaExt: EXT }).length, 1);
  assert.throws(() => importThemes(Buffer.from('{"x":1}'), 'x.json', { mediaDir: b, mediaExt: EXT }), /Nenhum tema/);
});

test('levar tudo para outro computador: exporta e restaura (mantém as senhas daqui)', async () => {
  const { buildFullZip, applyPendingRestore } = await import('../server/backup.js');
  const { DatabaseSync } = await import('node:sqlite');
  const A = fs.mkdtempSync(path.join(os.tmpdir(), 'pcA-')), B = fs.mkdtempSync(path.join(os.tmpdir(), 'pcB-'));
  const mk = (dir, song, pin) => { const d = new DatabaseSync(path.join(dir, 'louvores.db')); d.exec('CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE IF NOT EXISTS song (title TEXT)'); d.prepare('INSERT INTO song VALUES (?)').run(song); d.prepare('INSERT INTO setting VALUES (?,?)').run('pin_hash', pin); return d; };
  const dA = mk(A, 'Eu Me Rendo', 'pinA');
  fs.mkdirSync(path.join(A, 'media')); fs.writeFileSync(path.join(A, 'media', 'fundo.mp4'), 'VID');
  const zipFile = path.join(os.tmpdir(), 'tr-' + Date.now() + '.zip');
  await buildFullZip(dA, A, zipFile);
  dA.close();
  mk(B, 'Demonstração', 'pinB').close();
  fs.copyFileSync(zipFile, path.join(B, 'restaurar.zip'));
  const r = applyPendingRestore(B, path.join(B, 'louvores.db'));
  assert.equal(r.ok, true);
  const dB = new DatabaseSync(path.join(B, 'louvores.db'));
  assert.deepEqual(dB.prepare('SELECT title FROM song').all().map((x) => x.title), ['Eu Me Rendo']);
  assert.equal(dB.prepare("SELECT value FROM setting WHERE key='pin_hash'").get().value, 'pinB');
  dB.close();
  assert.equal(fs.readFileSync(path.join(B, 'media', 'fundo.mp4'), 'utf8'), 'VID');
  assert.ok(fs.readdirSync(B).some((f) => f.startsWith('antes-de-restaurar-')));
  assert.ok(!fs.existsSync(path.join(B, 'restaurar.zip')));
});
