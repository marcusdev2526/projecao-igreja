// Envio de arquivos para o sistema (painel e celular do pregador).
// PDF vira imagens aqui mesmo no navegador (pdf.js); o resto vai direto para o servidor.

const PDF = /\.pdf$/i;
const IMG_ONLY = /\.(png|jpe?g|webp)$/i;

export async function pdfToImages(file, onPage) {
  const pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) {
    onPage?.(i, doc.numPages);
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(2560 / base.width, Math.sqrt(14e6 / (base.width * base.height)), 8) }); // nítido no telão (2560) sem demorar; o iPhone não desenha canvas muito maior
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    out.push(await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.95)));
    page.cleanup();
  }
  return out;
}

// Página aberta pelo QR do pregador: os envios levam a chave do link (?s=…&k=…)
const qs = new URLSearchParams(location.search);
const withKey = (url) => (qs.get('k') ? url + (url.includes('?') ? '&' : '?') + 's=' + encodeURIComponent(qs.get('s') || '') + '&k=' + encodeURIComponent(qs.get('k')) : url);
export function xhrUpload(url, fd, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', withKey(url));
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => {
      let data = {};
      try { data = JSON.parse(x.responseText); } catch {}
      if (x.status >= 200 && x.status < 300) resolve(data);
      else reject(new Error(data.error || 'Falha no envio (' + x.status + ')'));
    };
    x.onerror = () => reject(new Error('Sem conexão com o computador da projeção'));
    x.send(fd);
  });
}

const baseName = (n) => n.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();

// Envia uma lista de arquivos. status(texto, fração 0..1) informa o andamento.
// asDeck: imagens soltas viram uma apresentação (em vez de mídia).
export async function sendFiles(files, { serviceId = '', author = '', status = () => {}, asDeck = false } = {}) {
  files = [...files];
  const results = [];
  const pdfs = files.filter((f) => PDF.test(f.name));
  const imgs = asDeck ? files.filter((f) => IMG_ONLY.test(f.name)) : [];
  const rest = files.filter((f) => !PDF.test(f.name) && !imgs.includes(f));

  for (const f of pdfs) {
    status(`Preparando ${f.name}…`, 0);
    try {
      const pages = await pdfToImages(f, (i, n) => status(`Preparando ${f.name}: página ${i} de ${n}`, (i / n) * 0.5));
      const fd = new FormData();
      fd.append('title', baseName(f.name));
      fd.append('author', author);
      fd.append('service_id', serviceId);
      pages.forEach((b, i) => fd.append('files', b, `p${String(i + 1).padStart(3, '0')}.jpg`));
      await xhrUpload('/api/decks', fd, (p) => status(`Enviando ${f.name}…`, 0.5 + p * 0.5));
      results.push({ name: f.name, ok: true, kind: 'deck', slides: pages.length });
    } catch (e) {
      results.push({ name: f.name, ok: false, error: e.message });
    }
  }
  if (imgs.length) {
    const fd = new FormData();
    fd.append('title', baseName(imgs[0].name));
    fd.append('author', author);
    fd.append('service_id', serviceId);
    imgs.forEach((f) => fd.append('files', f));
    try {
      await xhrUpload('/api/decks', fd, (p) => status(`Enviando imagens…`, p));
      results.push({ name: imgs.length + ' imagens', ok: true, kind: 'deck', slides: imgs.length });
    } catch (e) {
      results.push({ name: 'imagens', ok: false, error: e.message });
    }
  }
  // No aplicativo do Windows: arquivo de mídia grande vem direto da pasta (sem enviar pela rede)
  const MEDIA_RE = /\.(mp4|webm|mov|m4v|mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i;
  const pathOf = (f) => { try { return window.projApp?.pathOf?.(f) || ''; } catch { return ''; } };
  const big = window.projApp?.pathOf ? rest.filter((f) => f.size > 150 * 1024 * 1024 && MEDIA_RE.test(f.name) && pathOf(f)) : [];
  if (big.length) {
    status(`Preparando ${big.length > 1 ? big.length + ' arquivos grandes' : big[0].name}… (sem copiar pela rede)`, 0.2);
    try {
      const r = await fetch('/api/media/link', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ paths: big.map(pathOf), service_id: serviceId, author }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'erro');
      results.push(...(j.results || []));
      rest.splice(0, rest.length, ...rest.filter((f) => !big.includes(f)));
    } catch { /* se não der, envia do jeito normal */ }
  }
  if (rest.length) {
    const fd = new FormData();
    fd.append('author', author);
    fd.append('service_id', serviceId);
    rest.forEach((f) => fd.append('files', f));
    const hasPpt = rest.some((f) => /\.(pptx?|ppsx?|pps)$/i.test(f.name));
    try {
      const r = await xhrUpload('/api/upload', fd, (p) => status(p < 1 ? `Enviando ${rest.length} arquivo(s)… ${Math.round(p * 100)}%` : hasPpt ? 'Convertendo o PowerPoint em slides…' : 'Finalizando…', p));
      results.push(...(r.results || []));
    } catch (e) {
      rest.forEach((f) => results.push({ name: f.name, ok: false, error: e.message }));
    }
  }
  return results;
}
