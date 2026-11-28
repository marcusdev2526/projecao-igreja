// Avisos → QR Code: Pix (copia e cola oficial), WhatsApp, link, Wi-Fi ou texto.
// Monta um slide 1920×1080 com o QR grande e as informações; vai para o telão, para o culto ou vira cartaz.
// Tudo é feito aqui no computador: funciona sem internet.
import qrcode from '/vendor/qrcode.mjs';
import { pixPayload, guessKeyType, formatKey, plain } from '/shared/pix.js';

const $ = (id) => document.getElementById(id);
const KEY_NAME = { telefone: 'Telefone', cpf: 'CPF', cnpj: 'CNPJ', email: 'E-mail', aleatoria: 'Chave aleatória' };
const STYLES = {
  escuro: { bg: ['#0b1220', '#141d33'], fg: '#ffffff', sub: 'rgba(225,232,245,.78)', accent: '#7fb2ff' },
  azul: { bg: ['#0a2a5e', '#123f86'], fg: '#ffffff', sub: 'rgba(220,232,255,.85)', accent: '#ffd36b' },
  claro: { bg: ['#f4f1ea', '#e9e4d8'], fg: '#16130e', sub: 'rgba(40,34,26,.72)', accent: '#1f5fd1' },
};
qrcode.stringToBytes = (s) => [...new TextEncoder().encode(s)];

export function initQr({ api, cmd, toast, getService, openService }) {
  let type = 'pix';
  let last = null; // { data, lines, title }
  const val = (id) => $(id).value.trim();
  const phoneDigits = (s) => { const d = s.replace(/\D/g, ''); return d.length >= 12 && d.startsWith('55') ? d : '55' + d; };

  function build() {
    const title = val('qrmTitle');
    if (type === 'pix') {
      const key = val('qrmKey');
      if (!key) return { err: 'Digite a chave Pix (telefone, CPF, e-mail…)' };
      const kt = $('qrmKeyType').value || guessKeyType(key);
      const amount = parseFloat(val('qrmAmount').replace(/\./g, '').replace(',', '.')) || 0;
      const name = val('qrmName');
      if (!name) return { err: 'Digite o nome de quem recebe (como aparece no banco)' };
      $('qrmKeyInfo').textContent = `Chave reconhecida como ${KEY_NAME[kt]}: ${formatKey(key, kt)}. Se estiver errado, escolha o tipo ao lado.`;
      const data = pixPayload({ key, keyType: kt, name, city: val('qrmCity'), amount });
      const lines = [`Pix · ${KEY_NAME[kt]}`, formatKey(key, kt), plain(name) ? name : ''];
      if (amount) lines.push('Valor: ' + amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
      return { data, title: title || 'Oferta via Pix', lines, hint: 'Abra o app do banco → Pix → Ler QR Code', pix: data };
    }
    if (type === 'whats') {
      const n = val('qrmPhone');
      if (n.replace(/\D/g, '').length < 10) return { err: 'Digite o número com DDD' };
      const msg = val('qrmMsg');
      return { data: 'https://wa.me/' + phoneDigits(n) + (msg ? '?text=' + encodeURIComponent(msg) : ''), title: title || 'Fale com a gente', lines: ['WhatsApp', formatKey(n, 'telefone')], hint: 'Aponte a câmera do celular para o QR' };
    }
    if (type === 'link') {
      let u = val('qrmUrl');
      if (!u) return { err: 'Cole o link' };
      if (!/^[a-z]+:\/\//i.test(u)) u = 'https://' + u;
      return { data: u, title: title || 'Acesse', lines: [u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').slice(0, 42)], hint: 'Aponte a câmera do celular para o QR' };
    }
    if (type === 'wifi') {
      const ssid = val('qrmSsid');
      if (!ssid) return { err: 'Digite o nome da rede' };
      const pass = $('qrmPass').value;
      const e = (s) => s.replace(/([\;,:"])/g, '\\$1');
      return { data: `WIFI:T:${pass ? 'WPA' : 'nopass'};S:${e(ssid)};${pass ? 'P:' + e(pass) + ';' : ''};`, title: title || 'Wi-Fi da igreja', lines: ['Rede: ' + ssid, pass ? 'Senha: ' + pass : 'Sem senha'], hint: 'Aponte a câmera do celular para conectar' };
    }
    const t = $('qrmText').value.trim();
    if (!t) return { err: 'Digite o texto' };
    return { data: t, title: title || '', lines: [], hint: '' };
  }

  // desenha o slide
  function draw() {
    const c = $('qrmCanvas');
    const g = c.getContext('2d');
    const st = STYLES[$('qrmStyle').value] || STYLES.escuro;
    const r = build();
    $('qrmErr').hidden = !r.err;
    $('qrmErr').textContent = r.err || '';
    $('qrmCopy').hidden = type !== 'pix';
    last = r.err ? null : r;
    const grd = g.createLinearGradient(0, 0, 1920, 1080);
    grd.addColorStop(0, st.bg[0]); grd.addColorStop(1, st.bg[1]);
    g.fillStyle = grd; g.fillRect(0, 0, 1920, 1080);
    // QR (lado direito, dentro de um cartão branco)
    const box = 720, bx = 1920 - 150 - box, by = (1080 - box) / 2;
    g.fillStyle = '#ffffff';
    round(g, bx, by, box, box, 44); g.fill();
    if (r.err) {
      g.fillStyle = '#c9ced8'; g.font = '600 40px Inter, Arial'; g.textAlign = 'center';
      g.fillText('O QR aparece aqui', bx + box / 2, by + box / 2);
    } else {
      const qr = qrcode(0, 'M');
      qr.addData(r.data, 'Byte');
      qr.make();
      const n = qr.getModuleCount();
      const pad = 56, cell = Math.floor((box - pad * 2) / n), off = (box - cell * n) / 2;
      g.fillStyle = '#000';
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) g.fillRect(bx + off + x * cell, by + off + y * cell, cell, cell);
    }
    // textos (lado esquerdo)
    g.textAlign = 'left';
    const tx = 150, maxW = bx - tx - 90;
    let y = 380;
    const title = r.title ?? val('qrmTitle');
    g.fillStyle = st.fg;
    let fs = 96;
    g.font = `800 ${fs}px Inter, Arial`;
    const tl = wrap(g, title || '', maxW);
    while (tl.length > 2 && fs > 60) { fs -= 8; g.font = `800 ${fs}px Inter, Arial`; tl.splice(0, tl.length, ...wrap(g, title, maxW)); }
    y = 540 - ((tl.length * fs * 1.1) + (r.lines?.length || 0) * 70 + 120) / 2 + fs;
    for (const l of tl) { g.fillText(l, tx, y); y += fs * 1.1; }
    y += 30;
    (r.lines || []).forEach((l, i) => {
      if (!l) return;
      g.fillStyle = i === 0 ? st.accent : st.fg;
      g.font = i === 0 ? '700 40px Inter, Arial' : '600 54px Inter, Arial';
      g.fillText(fit(g, l, maxW), tx, y);
      y += i === 0 ? 70 : 72;
    });
    if (r.hint) { y += 24; g.fillStyle = st.sub; g.font = '500 36px Inter, Arial'; g.fillText(fit(g, r.hint, maxW), tx, y); }
  }
  function round(g, x, y, w, h, rad) { g.beginPath(); g.moveTo(x + rad, y); g.arcTo(x + w, y, x + w, y + h, rad); g.arcTo(x + w, y + h, x, y + h, rad); g.arcTo(x, y + h, x, y, rad); g.arcTo(x, y, x + w, y, rad); g.closePath(); }
  function wrap(g, text, w) { const out = []; let cur = ''; for (const word of String(text).split(/\s+/)) { const t = cur ? cur + ' ' + word : word; if (g.measureText(t).width > w && cur) { out.push(cur); cur = word; } else cur = t; } if (cur) out.push(cur); return out; }
  function fit(g, t, w) { let s = String(t); while (s.length > 4 && g.measureText(s).width > w) s = s.slice(0, -2); return s === String(t) ? s : s.trim() + '…'; }

  // salva o slide como imagem na Mídia
  async function uploadSlide() {
    if (!last) { toast($('qrmErr').textContent || 'Preencha os dados'); return null; }
    const blob = await new Promise((res) => $('qrmCanvas').toBlob(res, 'image/png'));
    const name = 'QR - ' + (plain(last.title) || 'aviso').slice(0, 40) + '.png';
    const fd = new FormData();
    fd.append('files', new File([blob], name, { type: 'image/png' }));
    const r = await fetch('/api/media', { method: 'POST', body: fd, credentials: 'same-origin' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.files?.length) { toast(j.error || 'Não consegui salvar a imagem'); return null; }
    return { url: j.files[0], name: decodeURIComponent(j.files[0].split('/').pop()), title: last.title || 'QR Code' };
  }

  $('qrMake').querySelectorAll('input, textarea').forEach((i) => { i.autocomplete = 'off'; i.setAttribute('data-lpignore', 'true'); i.setAttribute('data-1p-ignore', ''); i.spellcheck = false; });
  $('avQrBtn').onclick = () => { $('qrMake').showModal(); draw(); setTimeout(() => $(type === 'pix' ? 'qrmKey' : 'qrmTitle').focus(), 50); };
  $('qrmClose').onclick = () => $('qrMake').close();
  // cada tipo guarda o seu próprio título (trocar de Pix para Wi-Fi não leva o "PIX" junto)
  const titles = {};
  const PH = { pix: 'Ex.: Oferta para o irmão João', whats: 'Ex.: Inscrições pelo WhatsApp', link: 'Ex.: Inscreva-se no congresso', wifi: 'Ex.: Wi-Fi da igreja', texto: 'Título (opcional)' };
  $('qrmTypes').onclick = (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    titles[type] = $('qrmTitle').value;
    type = b.dataset.t;
    $('qrmTitle').value = titles[type] || '';
    $('qrmTitle').placeholder = PH[type] || '';
    $('qrmTypes').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    $('qrMake').querySelectorAll('[data-for]').forEach((d) => (d.hidden = d.dataset.for !== type));
    draw();
  };
  $('qrMake').addEventListener('input', () => draw());
  $('qrMake').addEventListener('change', () => draw());
  $('qrmShow').onclick = async () => { const m = await uploadSlide(); if (!m) return; cmd({ type: 'media', url: m.url, mtype: 'image', name: m.title }); toast('QR no telão'); };
  $('qrmAdd').onclick = async () => {
    const svc = getService();
    if (!svc) return toast('Abra um culto primeiro');
    const m = await uploadSlide();
    if (!m) return;
    await api(`/api/services/${svc.id}/items`, { method: 'POST', body: { kind: 'media', title: m.title, text: JSON.stringify({ type: 'image', url: m.url, name: m.title, after: 'stop' }) } });
    await openService(svc.id);
    toast('QR Code colocado no culto · Ctrl+Z desfaz');
  };
  $('qrmPoster').onclick = async () => { const m = await uploadSlide(); if (!m) return; await api('/api/posters', { method: 'POST', body: { names: [m.name] } }); toast('QR fixado nos Cartazes (Esc mostra)'); };
  $('qrmSave').onclick = () => { if (!last) return; const a = document.createElement('a'); a.href = $('qrmCanvas').toDataURL('image/png'); a.download = 'QR - ' + (plain(last.title) || 'aviso') + '.png'; a.click(); };
  $('qrmCopy').onclick = async () => { if (!last?.pix) return; try { await navigator.clipboard.writeText(last.pix); toast('Pix copia e cola copiado'); } catch { toast('Não consegui copiar'); } };
}
