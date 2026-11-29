// Pacote de temas (.zip): temas.json + as imagens/vídeos que eles usam (pasta midia/).
// Serve para levar os temas para outro computador ou trocar temas com outras igrejas.
import AdmZip from 'adm-zip';
import fs from 'node:fs';
import path from 'node:path';

const FORMAT = 'projecao-adpc-temas';

// todos os "/media/arquivo" usados dentro do tema (fundo, logo…)
function mediaRefs(obj, out = new Set()) {
  if (typeof obj === 'string') { const m = obj.match(/^\/media\/([^/?#]+)$/); if (m) out.add(decodeURIComponent(m[1])); }
  else if (obj && typeof obj === 'object') for (const v of Object.values(obj)) mediaRefs(v, out);
  return out;
}
function remap(obj, map) {
  if (typeof obj === 'string') { const m = obj.match(/^\/media\/([^/?#]+)$/); return m && map.has(decodeURIComponent(m[1])) ? '/media/' + encodeURIComponent(map.get(decodeURIComponent(m[1]))) : obj; }
  if (Array.isArray(obj)) return obj.map((v) => remap(v, map));
  if (obj && typeof obj === 'object') return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, remap(v, map)]));
  return obj;
}

export function exportThemes(themes, mediaDir) {
  const zip = new AdmZip();
  const files = new Set();
  const list = themes.map(({ custom, ...t }) => { mediaRefs(t, files); return t; });
  zip.addFile('temas.json', Buffer.from(JSON.stringify({ format: FORMAT, version: 1, exportedAt: new Date().toISOString(), themes: list }, null, 2)));
  for (const f of files) {
    const p = path.join(mediaDir, path.basename(f));
    if (fs.existsSync(p)) zip.addLocalFile(p, 'midia');
  }
  return zip.toBuffer();
}

// Lê .zip (ou .json) e devolve os temas prontos para salvar, já com a mídia copiada para mediaDir
export function importThemes(buf, fileName, { mediaDir, mediaExt, existingIds = new Set() }) {
  const jsons = [];
  const media = new Map(); // nome no pacote → Buffer
  if (/\.json$/i.test(fileName) || buf[0] === 0x7b) jsons.push(buf.toString('utf8'));
  else {
    let zip;
    try { zip = new AdmZip(buf); } catch { throw new Error('Arquivo inválido: envie o .zip de temas (ou um .json)'); }
    for (const e of zip.getEntries()) {
      if (e.isDirectory) continue;
      const name = e.entryName.replace(/\\/g, '/');
      if (name.includes('..')) continue;
      const base = path.basename(name);
      if (/\.json$/i.test(base)) jsons.push(e.getData().toString('utf8'));
      else if (mediaExt[(base.split('.').pop() || '').toLowerCase()]) media.set(base, e);
    }
  }
  const themes = [];
  for (const j of jsons) {
    let d;
    try { d = JSON.parse(j.replace(/^﻿/, '')); } catch { continue; }
    const arr = Array.isArray(d) ? d : Array.isArray(d?.themes) ? d.themes : d && typeof d === 'object' && (d.bg || d.text) ? [d] : [];
    for (const t of arr) if (t && typeof t === 'object' && (t.bg || t.text)) themes.push(t);
  }
  if (!themes.length) throw new Error('Nenhum tema encontrado no arquivo');
  // copia a mídia usada (se já existir um arquivo igual, reaproveita)
  const map = new Map();
  const needed = new Set();
  themes.forEach((t) => mediaRefs(t, needed));
  for (const f of needed) {
    const e = media.get(path.basename(f));
    if (!e) continue;
    const data = e.getData();
    let dest = path.basename(f).replace(/[^a-zA-Z0-9._-]+/g, '-');
    const p = path.join(mediaDir, dest);
    if (fs.existsSync(p) && fs.statSync(p).size !== data.length) dest = dest.replace(/(\.[^.]+)$/, `-${Date.now().toString(36)}$1`);
    if (!fs.existsSync(path.join(mediaDir, dest))) fs.writeFileSync(path.join(mediaDir, dest), data);
    map.set(f, dest);
  }
  return themes.map((t) => {
    const { custom, ...rest } = remap(t, map);
    const id = typeof rest.id === 'string' && /^tema-[a-z0-9-]{1,40}$/i.test(rest.id) && !existingIds.has(rest.id) ? rest.id : undefined;
    return { ...rest, id, name: String(rest.name || 'Tema importado').slice(0, 40) };
  });
}
