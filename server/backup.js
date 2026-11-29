// Backup automático: banco (louvores, cultos, temas, configurações) + mídias + apresentações num .zip por dia
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { DatabaseSync } from 'node:sqlite';

// Senhas e chaves nunca vão para o backup (ele pode ficar no pen drive ou no Google Drive)
export const SECRET_KEYS = ['update_token', 'ai_key', 'pin_hash', 'sessions', 'invite_secret', 'control_key'];

// Monta o .zip completo (sem senhas) num arquivo temporário e devolve o caminho
export async function buildFullZip(db, dataDir, outFile) {
  const tmpDb = path.join(dataDir, `backup-${Date.now()}.db`);
  try {
    db.exec(`VACUUM INTO '${tmpDb.replace(/'/g, "''")}'`);
    const clean = new DatabaseSync(tmpDb);
    clean.prepare(`DELETE FROM setting WHERE key IN (${SECRET_KEYS.map(() => '?').join(',')})`).run(...SECRET_KEYS);
    clean.exec('VACUUM');
    clean.close();
    const zip = new AdmZip();
    zip.addLocalFile(tmpDb, '', 'projecao.db');
    for (const sub of ['media', 'decks']) {
      const p = path.join(dataDir, sub);
      if (fs.existsSync(p)) zip.addLocalFolder(p, sub);
    }
    await new Promise((res, rej) => zip.writeZip(outFile, (err) => (err ? rej(err) : res())));
    return outFile;
  } finally {
    fs.rmSync(tmpDb, { force: true });
  }
}

// Restaurar (outro computador): roda ANTES de abrir o banco. O .zip foi deixado em dataDir/restaurar.zip.
// O banco atual fica guardado (antes-de-restaurar-AAAA-MM-DD.db); senhas/chaves deste computador continuam.
export function applyPendingRestore(dataDir, dbFile) {
  const pending = path.join(dataDir, 'restaurar.zip');
  if (!fs.existsSync(pending)) return null;
  try {
    const zip = new AdmZip(pending);
    const entry = zip.getEntry('projecao.db');
    if (!entry) throw new Error('backup sem projecao.db');
    const data = entry.getData();
    if (data.subarray(0, 15).toString() !== 'SQLite format 3') throw new Error('banco inválido');
    // guarda as senhas/chaves deste computador
    let secrets = [];
    if (fs.existsSync(dbFile)) {
      try {
        const old = new DatabaseSync(dbFile);
        secrets = old.prepare(`SELECT key, value FROM setting WHERE key IN (${SECRET_KEYS.map(() => '?').join(',')})`).all(...SECRET_KEYS);
        old.close();
      } catch {}
      fs.copyFileSync(dbFile, path.join(dataDir, `antes-de-restaurar-${new Date().toLocaleDateString('sv-SE')}-${Date.now().toString(36)}.db`));
    }
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(dbFile + ext, { force: true });
    fs.writeFileSync(dbFile, data);
    if (secrets.length) {
      const nd = new DatabaseSync(dbFile);
      const st = nd.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      for (const r of secrets) st.run(r.key, r.value);
      nd.close();
    }
    // mídias e apresentações: junta (não apaga o que já existe aqui)
    let files = 0;
    for (const e of zip.getEntries()) {
      if (e.isDirectory) continue;
      const name = e.entryName.replace(/\\/g, '/');
      if (!/^(media|decks)\//.test(name) || name.includes('..')) continue;
      const dest = path.join(dataDir, name);
      if (!dest.startsWith(dataDir + path.sep)) continue;
      if (fs.existsSync(dest)) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, e.getData());
      files++;
    }
    return { ok: true, files };
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    fs.rmSync(pending, { force: true });
  }
}

export function makeBackup({ db, dataDir, getDir, keep = 10 }) {
  let running = false;
  async function run() {
    const dir = String(getDir() || '').trim();
    if (!dir) throw new Error('Escolha a pasta do backup em Configurações');
    if (!fs.existsSync(dir)) throw new Error('A pasta do backup não existe: ' + dir);
    if (running) throw new Error('Um backup já está em andamento');
    running = true;
    const stamp = new Date().toLocaleDateString('sv-SE');
    const tmpDb = path.join(dataDir, `backup-${Date.now()}.db`);
    try {
      db.exec(`VACUUM INTO '${tmpDb.replace(/'/g, "''")}'`);
      const clean = new DatabaseSync(tmpDb);
      clean.prepare(`DELETE FROM setting WHERE key IN (${SECRET_KEYS.map(() => '?').join(',')})`).run(...SECRET_KEYS);
      clean.exec('VACUUM');
      clean.close();
      const zip = new AdmZip();
      zip.addLocalFile(tmpDb, '', 'projecao.db');
      for (const sub of ['media', 'decks']) {
        const p = path.join(dataDir, sub);
        if (fs.existsSync(p)) zip.addLocalFolder(p, sub);
      }
      const file = path.join(dir, `projecao-backup-${stamp}.zip`);
      await new Promise((res, rej) => zip.writeZip(file, (err) => (err ? rej(err) : res())));
      // mantém só os mais recentes
      fs.readdirSync(dir)
        .filter((f) => /^projecao-backup-\d{4}-\d{2}-\d{2}\.zip$/.test(f))
        .sort()
        .reverse()
        .slice(keep)
        .forEach((f) => fs.rmSync(path.join(dir, f), { force: true }));
      return { file, size: fs.statSync(file).size, date: stamp };
    } finally {
      fs.rmSync(tmpDb, { force: true });
      running = false;
    }
  }
  return { run };
}
