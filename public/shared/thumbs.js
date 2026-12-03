// Miniaturas leves das mídias. Abrir dezenas de <video> e fotos de 12 MP só para mostrar a lista deixava
// o painel lento (cada vídeo carrega um tocador). Aqui cada miniatura é feita UMA vez (pequena, 320 px),
// guardada no computador (/thumbs) e reaproveitada por todos: painel, celular, outras janelas.
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const made = new Map(); // nome → endereço da miniatura
// duas filas: fotos (rápidas, 2 de cada vez) e vídeos (1 de cada vez) — um vídeo lento não segura as fotos
const lanes = { image: { jobs: [], busy: 0, max: 2 }, video: { jobs: [], busy: 0, max: 1 } };
const failed = new Set();
const attr = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function thumbImg(m, extra = '') {
  if (!m || m.type === 'audio') return '';
  const src = made.get(m.name) || m.thumb;
  if (src) return `<img src="${attr(src)}" loading="lazy" decoding="async" alt="" ${extra}>`;
  return `<img src="${BLANK}" data-th="${attr(m.name)}" data-u="${attr(m.url)}" data-t="${m.type}" class="th-wait" alt="" ${extra}>`;
}
// procura as miniaturas que faltam dentro de "root" e faz uma de cada vez
export function fillThumbs(root, { save = true } = {}) {
  root?.querySelectorAll('img[data-th]').forEach((el) => {
    const name = el.dataset.th;
    if (made.has(name)) { el.src = made.get(name); el.removeAttribute('data-th'); el.classList.remove('th-wait'); return; }
    if (failed.has(name)) return;
    const L = lanes[el.dataset.t === 'image' ? 'image' : 'video'];
    if (!L.jobs.some((j) => j.name === name)) L.jobs.push({ name, url: el.dataset.u, type: el.dataset.t, save: save && !el.dataset.nosave });
  });
  run(lanes.image); run(lanes.image); run(lanes.video);
}
async function run(L) {
  if (L.busy >= L.max) return;
  const j = L.jobs.shift();
  if (!j) return;
  L.busy++;
  try {
    const blob = await make(j.url, j.type);
    if (blob) {
      const u = URL.createObjectURL(blob);
      made.set(j.name, u);
      document.querySelectorAll(`img[data-th="${CSS.escape(j.name)}"]`).forEach((el) => { el.src = u; el.removeAttribute('data-th'); el.classList.remove('th-wait'); });
      if (j.save) {
        const fd = new FormData();
        fd.append('thumb', blob, 'thumb.jpg');
        fetch('/api/media/' + encodeURIComponent(j.name) + '/thumb', { method: 'POST', body: fd, credentials: 'same-origin' }).catch(() => {});
      }
    } else failed.add(j.name);
  } catch { failed.add(j.name); }
  L.busy--;
  setTimeout(() => run(L), 20);
}
function make(url, type) {
  return new Promise((resolve) => {
    const W = 320;
    const done = (src, w, h, cleanup) => {
      try {
        const c = document.createElement('canvas');
        c.width = W; c.height = Math.round(W * 9 / 16);
        const g = c.getContext('2d');
        g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
        const k = Math.min(c.width / w, c.height / h);
        g.drawImage(src, (c.width - w * k) / 2, (c.height - h * k) / 2, w * k, h * k);
        c.toBlob((b) => resolve(b), 'image/jpeg', 0.72);
      } catch { resolve(null); }
      cleanup?.();
    };
    const t = setTimeout(() => resolve(null), type === 'image' ? 8000 : 4000);
    if (type === 'image') {
      const img = new Image();
      img.onload = () => { clearTimeout(t); img.onerror = null; done(img, img.naturalWidth, img.naturalHeight, () => (img.src = '')); };
      img.onerror = () => { clearTimeout(t); resolve(null); };
      img.src = url;
    } else {
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      const end = () => { v.onerror = v.onseeked = v.onloadedmetadata = null; v.removeAttribute('src'); v.load(); };
      v.onloadedmetadata = () => { if (!v.videoWidth) { clearTimeout(t); resolve(null); end(); return; } v.currentTime = Math.min(1, (v.duration || 2) / 3); };
      v.onseeked = () => { clearTimeout(t); done(v, v.videoWidth, v.videoHeight, end); };
      v.onerror = () => { clearTimeout(t); resolve(null); end(); };
      v.src = url;
    }
  });
}
