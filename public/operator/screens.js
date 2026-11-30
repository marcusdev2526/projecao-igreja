// Telas: o telão principal e telas extras (saídas). Cada saída tem uma "tela de design" (canvas) e
// recortes: um pedaço do canvas vai para um lugar da saída — para painéis de LED separados, telões laterais,
// TV de retorno só com a letra, etc. Também escolhe o que aparece (fundo, letra, vídeos, logo) e o som.
const CANVAS_PRESETS = [[1920, 1080, '1 tela 16:9'], [3840, 1080, '2 telas lado a lado'], [5760, 1080, '3 telas lado a lado'], [2560, 1080, 'Ultrawide 21:9'], [1440, 1080, '4:3'], [1080, 1920, 'Vertical'], [3840, 2160, '4K']];
const OUT_PRESETS = [[1920, 1080, 'Full HD 1920×1080'], [1280, 720, 'HD 1280×720'], [3840, 2160, '4K 3840×2160'], [1920, 1200, '1920×1200'], [1024, 768, '1024×768 (projetor antigo)'], [3840, 1080, '3840×1080'], [1080, 1920, 'Vertical 1080×1920']];
const clone = (o) => JSON.parse(JSON.stringify(o));

export function initScreens({ api, toast, esc, socket, getLive, openStudio }) {
  const $ = (id) => document.getElementById(id);
  let outputs = [], selId = 'main', selSlice = 0, displays = null, lastGap = 0;
  const cur = () => outputs.find((o) => o.id === selId);

  socket.on('outputs', (list) => {
    outputs = list;
    if ($('screensDlg').open && !dragging) { if (!cur() && selId !== 'main') selId = 'main'; paintList(); if (!saving) paintEdit(); }
  });
  $('screensBtn').onclick = async () => {
    outputs = await api('/api/outputs');
    try { displays = window.projApp ? await window.projApp.telaoInfo() : null; } catch { displays = null; }
    $('screensDlg').showModal();
    paintList();
    paintEdit();
  };
  $('scrClose').onclick = () => $('screensDlg').close();
  $('scrStudio').onclick = () => { $('screensDlg').close(); openStudio(); };
  $('scrAdd').onclick = async () => {
    const n = outputs.length + 1;
    const o = { id: 'out-' + Date.now().toString(36), name: 'Tela ' + (n + 1), monitor: 'auto', canvas: { w: 1920, h: 1080 }, out: { w: 1920, h: 1080 }, slices: [], show: { bg: true, letra: true, midia: true, logo: true }, sound: false };
    const saved = await api('/api/outputs/' + o.id, { method: 'PUT', body: o });
    outputs.push(saved);
    selId = saved.id; selSlice = 0;
    paintList(); paintEdit();
  };

  function paintList() {
    const live = getLive();
    const ar = +live?.aspect || 16 / 9;
    const item = (id, name, sub, ic) => `<button class="scr-it ${selId === id ? 'on' : ''}" data-id="${esc(id)}"><span class="scr-ic">${ic}</span><span><b>${esc(name)}</b><small>${esc(sub)}</small></span></button>`;
    $('scrList').innerHTML = item('main', 'Telão principal', `Formato ${ar.toFixed(2).replace('.', ',')} · ${(getLive()?.themeId && document.getElementById('themeName')?.textContent) || ''}`, '★')
      + outputs.map((o, i) => item(o.id, o.name, `${o.canvas.w}×${o.canvas.h} → ${o.out.w}×${o.out.h} · ${o.slices.length || 1} recorte${(o.slices.length || 1) > 1 ? 's' : ''}`, String(i + 2))).join('')
      + '<p class="muted small scr-help">Crie uma <b>saída</b> para cada telão/TV extra (painéis de LED, telas laterais, TV de retorno). Na saída você escolhe o pedaço da tela que cada uma mostra e o que aparece nela.</p>';
  }
  $('scrList').onclick = (e) => { const b = e.target.closest('.scr-it'); if (!b) return; selId = b.dataset.id; selSlice = 0; paintList(); paintEdit(); };

  // ------------------------------------------------ editor
  let saveT, saving = false;
  function save() {
    const o = cur();
    if (!o) return;
    clearTimeout(saveT);
    saving = true;
    saveT = setTimeout(async () => {
      try { const r = await api('/api/outputs/' + encodeURIComponent(o.id), { method: 'PUT', body: o }); Object.assign(o, r); } catch (e) { toast(e.message); }
      setTimeout(() => (saving = false), 300);
      paintList();
    }, 350);
  }
  const slicesOf = (o) => (o.slices.length ? o.slices : null);
  function fullSlice(o) { return { id: 's' + Date.now().toString(36), name: 'Recorte 1', src: { x: 0, y: 0, w: o.canvas.w, h: o.canvas.h }, dst: { x: 0, y: 0, w: o.out.w, h: o.out.h } }; }

  function paintMain() {
    const live = getLive();
    const ar = +live?.aspect || 16 / 9;
    $('scrEdit').innerHTML = `
      <div class="se-top"><h3>Telão principal</h3><div class="acts"><button class="btn sm" data-m="open">Abrir / mostrar</button><button class="btn sm" data-m="close">Fechar</button><button class="btn sm ${live?.testGrid ? 'primary' : ''}" data-m="grid">Grade de ajuste</button></div></div>
      <div class="se-card">
        <div class="se-main-pv" style="--ar:${ar}"><iframe src="/screen.html?embed" title="Telão"></iframe></div>
        <div class="se-main-info">
          <p>É a janela do projetor/TV de sempre. O formato é detectado sozinho: <b>${ar.toFixed(2).replace('.', ',')}:1</b>${Math.abs(ar - 16 / 9) < 0.02 ? ' (16:9)' : ''}.</p>
          ${displays ? `<p class="muted small">Monitores ligados: ${displays.displays.map((d) => `Monitor ${d.n} · ${d.w}×${d.h}${d.panel ? ' (painel)' : ''}${d.telao ? ' ✓ telão' : ''}`).join(' · ')}</p><p class="muted small">Para trocar o monitor do telão use o selo verde “Telão aberto” no topo.</p>` : '<p class="muted small">No navegador: arraste a janela do telão para o projetor e aperte F11.</p>'}
          <p class="muted small">Quer criar fundos que se movimentam no formato certo do telão? Use o <b>✦ Estúdio de design</b> (em cima).</p>
        </div>
      </div>`;
    $('scrEdit').onclick = (e) => {
      const m = e.target.closest('[data-m]')?.dataset.m;
      if (m === 'open') $('openScreen').click();
      if (m === 'close') socket.emit('screen-close');
      if (m === 'grid') { socket.emit('cmd', { type: 'test-grid', value: !getLive()?.testGrid }); setTimeout(paintMain, 300); }
    };
    $('scrEdit').oninput = $('scrEdit').onchange = null;
  }

  function sizeOpts(list, w, h) {
    const k = list.findIndex(([a, b]) => a === w && b === h);
    return list.map(([a, b, n], i) => `<option value="${i}" ${i === k ? 'selected' : ''}>${esc(n)}${n.includes('×') ? '' : ` · ${a}×${b}`}</option>`).join('') + `<option value="c" ${k < 0 ? 'selected' : ''}>Personalizado</option>`;
  }
  function paintEdit() {
    if (selId === 'main') return paintMain();
    const o = cur();
    if (!o) return paintMain();
    const sl = slicesOf(o) || [fullSlice(o)];
    selSlice = Math.min(selSlice, sl.length - 1);
    const mon = displays ? `<label class="se-f">Monitor <select class="sel" data-f="monitor"><option value="auto">Automático</option>${displays.displays.map((d) => `<option value="${d.id}" ${o.monitor === d.id ? 'selected' : ''}>Monitor ${d.n} · ${d.w}×${d.h}${d.panel ? ' (painel)' : ''}</option>`).join('')}</select></label>` : '';
    $('scrEdit').innerHTML = `
      <div class="se-top"><input class="title-in" data-f="name" value="${esc(o.name)}" maxlength="40">
        <div class="acts"><button class="btn sm primary" data-m="open">Abrir nesta tela</button><button class="btn sm" data-m="close">Fechar</button><button class="btn sm" data-m="ident" title="Mostra o número e o nome de cada recorte na própria tela por 4 segundos">Identificar</button><button class="btn sm danger" data-m="del">Excluir</button></div></div>
      <div class="se-cols">
        <section class="se-card">
          <div class="se-h"><b>1 · Tela de design</b><span class="muted small">o “quadro” inteiro onde o tema é desenhado</span></div>
          <div class="se-row"><select class="sel" data-f="canvasPreset">${sizeOpts(CANVAS_PRESETS, o.canvas.w, o.canvas.h)}</select>
            <input type="number" data-f="canvas.w" value="${o.canvas.w}" min="100" max="20000"> × <input type="number" data-f="canvas.h" value="${o.canvas.h}" min="100" max="20000"></div>
          <div class="se-box se-canvas" id="seCanvas" style="--ar:${o.canvas.w / o.canvas.h}"><iframe src="/screen.html?out=preview&hide=${Object.entries(o.show).filter(([, v]) => !v).map(([k]) => k).join(',')}" title="Prévia"></iframe></div>
          <p class="muted small">Arraste os retângulos para escolher o pedaço que cada recorte pega. Puxe o canto para mudar o tamanho.</p>
        </section>
        <section class="se-card">
          <div class="se-h"><b>2 · Saída (cabo HDMI)</b><span class="muted small">o sinal que vai para o telão/TV</span></div>
          <div class="se-row">${mon}<select class="sel" data-f="outPreset">${sizeOpts(OUT_PRESETS, o.out.w, o.out.h)}</select>
            <input type="number" data-f="out.w" value="${o.out.w}" min="100" max="20000"> × <input type="number" data-f="out.h" value="${o.out.h}" min="100" max="20000"></div>
          <div class="se-box se-out" id="seOut" style="--ar:${o.out.w / o.out.h}"></div>
          <p class="muted small">Onde cada recorte aparece na saída. Ex.: 3 painéis de LED ligados num processador só: os 3 pedaços ficam lado a lado no mesmo sinal.</p>
        </section>
      </div>
      <section class="se-card">
        <div class="se-h"><b>3 · Recortes</b>
          <span class="se-tools"><button class="btn sm" data-m="addSlice">+ Recorte</button>
          <span class="se-split">Dividir em <input type="number" data-x="n" value="${Math.max(2, sl.length)}" min="1" max="12"> painéis, espaço <input type="number" data-x="gap" value="${lastGap}" min="0" max="4000"> px <button class="btn sm" data-m="split">Aplicar</button></span>
          <button class="btn sm" data-m="pack" title="Coloca os recortes lado a lado ocupando a saída">Organizar na saída</button>
          <button class="btn sm" data-m="reset" title="Volta para um recorte só, a tela inteira">Tela inteira</button></span></div>
        <div class="se-slices">${sl.map((s, i) => `<div class="se-sl ${i === selSlice ? 'on' : ''}" data-i="${i}"><b>${i + 1}</b><input data-s="name" value="${esc(s.name)}" maxlength="30">
          <span class="se-nums">pega <i>x</i><input type="number" data-s="src.x" value="${s.src.x}"><i>y</i><input type="number" data-s="src.y" value="${s.src.y}"><i>L</i><input type="number" data-s="src.w" value="${s.src.w}"><i>A</i><input type="number" data-s="src.h" value="${s.src.h}"></span>
          <span class="se-nums">vai para <i>x</i><input type="number" data-s="dst.x" value="${s.dst.x}"><i>y</i><input type="number" data-s="dst.y" value="${s.dst.y}"><i>L</i><input type="number" data-s="dst.w" value="${s.dst.w}"><i>A</i><input type="number" data-s="dst.h" value="${s.dst.h}"></span>
          ${sl.length > 1 ? '<button class="se-x" data-m="delSlice" title="Excluir recorte">✕</button>' : ''}</div>`).join('')}</div>
      </section>
      <section class="se-card se-show">
        <div class="se-h"><b>4 · O que aparece nesta tela</b></div>
        <label class="chk"><input type="checkbox" data-sh="bg" ${o.show.bg ? 'checked' : ''}> Fundo do tema (design, vídeo, imagem)</label>
        <label class="chk"><input type="checkbox" data-sh="letra" ${o.show.letra ? 'checked' : ''}> Letra, Bíblia e avisos</label>
        <label class="chk"><input type="checkbox" data-sh="midia" ${o.show.midia ? 'checked' : ''}> Vídeos e imagens da Mídia</label>
        <label class="chk"><input type="checkbox" data-sh="logo" ${o.show.logo ? 'checked' : ''}> Logo e marca da igreja</label>
        <label class="chk se-snd"><input type="checkbox" data-f="sound" ${o.sound ? 'checked' : ''}> O som dos vídeos sai por esta tela <small class="muted">(só marque se o telão principal não estiver aberto, senão o som sai duas vezes)</small></label>
      </section>`;
    drawRects();
    $('scrEdit').onclick = onClick;
    $('scrEdit').oninput = onInput;
    $('scrEdit').onchange = onChange;
  }

  function onClick(e) {
    const o = cur();
    const slEl = e.target.closest('.se-sl');
    if (slEl && !e.target.closest('[data-m]') && +slEl.dataset.i !== selSlice) { selSlice = +slEl.dataset.i; markSel(); }
    const m = e.target.closest('[data-m]')?.dataset.m;
    if (!m || !o) return;
    if (m === 'open') openOutput(o);
    else if (m === 'close') { socket.emit('output-close', o.id); window.projApp?.closeOutput?.(o.id); }
    else if (m === 'ident') socket.emit('output-identify', o.id);
    else if (m === 'del') {
      if (!confirm(`Excluir a tela "${o.name}"?`)) return;
      window.projApp?.closeOutput?.(o.id);
      api('/api/outputs/' + encodeURIComponent(o.id), { method: 'DELETE' }).then(() => { outputs = outputs.filter((x) => x !== o); selId = 'main'; paintList(); paintEdit(); });
      return;
    } else if (m === 'addSlice') {
      if (!o.slices.length) o.slices = [fullSlice(o)];
      const w = Math.round(o.canvas.w / 3), h = Math.round(o.canvas.h / 3);
      o.slices.push({ id: 's' + Date.now().toString(36), name: 'Recorte ' + (o.slices.length + 1), src: { x: Math.round((o.canvas.w - w) / 2), y: Math.round((o.canvas.h - h) / 2), w, h }, dst: { x: 0, y: 0, w: Math.round(o.out.w / 2), h: Math.round(o.out.h / 2) } });
      selSlice = o.slices.length - 1;
      save(); paintEdit();
    } else if (m === 'delSlice') {
      o.slices.splice(+slEl.dataset.i, 1);
      if (o.slices.length === 1 && sameRect(o.slices[0].src, { x: 0, y: 0, ...o.canvas }) && sameRect(o.slices[0].dst, { x: 0, y: 0, ...o.out })) o.slices = [];
      selSlice = 0; save(); paintEdit();
    } else if (m === 'split') {
      const n = Math.max(1, Math.min(12, +$('scrEdit').querySelector('[data-x="n"]').value || 1));
      const gap = (lastGap = Math.max(0, +$('scrEdit').querySelector('[data-x="gap"]').value || 0));
      const w = Math.max(1, Math.round((o.canvas.w - gap * (n - 1)) / n));
      o.slices = Array.from({ length: n }, (_, i) => ({ id: 's' + i + Date.now().toString(36), name: 'Painel ' + (i + 1), src: { x: Math.round(i * (w + gap)), y: 0, w, h: o.canvas.h }, dst: { x: 0, y: 0, w: 1, h: 1 } }));
      pack(o); selSlice = 0; save(); paintEdit();
    } else if (m === 'pack') { if (!o.slices.length) o.slices = [fullSlice(o)]; pack(o); save(); paintEdit(); }
    else if (m === 'reset') { o.slices = []; selSlice = 0; save(); paintEdit(); }
  }
  const sameRect = (a, b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
  function pack(o) {
    const total = o.slices.reduce((t, s) => t + s.src.w, 0) || 1;
    let x = 0;
    o.slices.forEach((s, i) => {
      const w = i === o.slices.length - 1 ? o.out.w - x : Math.round((s.src.w / total) * o.out.w);
      s.dst = { x, y: 0, w, h: o.out.h };
      x += w;
    });
  }
  function setPath(obj, path, v) { const ks = path.split('.'); const last = ks.pop(); ks.reduce((a, k) => a[k], obj)[last] = v; }
  function onInput(e) {
    const o = cur();
    if (!o) return;
    const t = e.target;
    if (t.dataset.f === 'name') { o.name = t.value; save(); return; }
    if (t.dataset.s) {
      if (!o.slices.length) o.slices = [fullSlice(o)];
      const s = o.slices[+t.closest('.se-sl').dataset.i];
      setPath(s, t.dataset.s, t.type === 'number' ? Math.round(+t.value || 0) : t.value);
      drawRects(); save();
    }
  }
  function onChange(e) {
    const o = cur();
    if (!o) return;
    const t = e.target, f = t.dataset.f;
    if (t.dataset.sh) { o.show[t.dataset.sh] = t.checked; save(); paintEdit(); return; }
    if (f === 'sound') { o.sound = t.checked; if (t.checked) outputs.forEach((x) => { if (x !== o) x.sound = false; }); save(); return; }
    if (f === 'monitor') {
      o.monitor = t.value;
      const d = displays?.displays.find((x) => x.id === t.value);
      if (d) { o.out = { w: d.w, h: d.h }; if (!o.slices.length) o.canvas = { ...o.out }; }
      save(); paintEdit(); return;
    }
    if (f === 'canvasPreset' || f === 'outPreset') {
      if (t.value === 'c') return;
      const [w, h] = (f === 'canvasPreset' ? CANVAS_PRESETS : OUT_PRESETS)[+t.value];
      resize(o, f === 'canvasPreset' ? 'canvas' : 'out', w, h);
      return;
    }
    if (/^(canvas|out)\.[wh]$/.test(f)) {
      const [k, d] = f.split('.');
      const v = Math.max(100, Math.min(20000, Math.round(+t.value || 0)));
      resize(o, k, d === 'w' ? v : o[k].w, d === 'h' ? v : o[k].h);
    }
  }
  // mudou o tamanho: os recortes acompanham na mesma proporção
  function resize(o, k, w, h) {
    const kx = w / o[k].w, ky = h / o[k].h;
    const key = k === 'canvas' ? 'src' : 'dst';
    o.slices.forEach((s) => { const r = s[key]; s[key] = { x: Math.round(r.x * kx), y: Math.round(r.y * ky), w: Math.round(r.w * kx), h: Math.round(r.h * ky) }; });
    o[k] = { w, h };
    save(); paintEdit();
  }

  // ------------------------------------------------ retângulos arrastáveis
  let dragging = false;
  function drawRects() {
    const o = cur();
    if (!o) return;
    const sl = slicesOf(o) || [fullSlice(o)];
    const put = (box, key, space) => {
      if (!box) return;
      box.querySelectorAll('.re').forEach((x) => x.remove());
      sl.forEach((s, i) => {
        const r = s[key];
        const d = document.createElement('div');
        d.className = 're' + (i === selSlice ? ' on' : '');
        d.dataset.i = i;
        d.style.cssText = `left:${(r.x / space.w) * 100}%;top:${(r.y / space.h) * 100}%;width:${(r.w / space.w) * 100}%;height:${(r.h / space.h) * 100}%`;
        d.innerHTML = `<span>${i + 1}</span><i class="re-h"></i>`;
        d.onpointerdown = (e) => startDrag(e, o, i, key, space, box);
        box.appendChild(d);
      });
    };
    put($('seCanvas'), 'src', o.canvas);
    put($('seOut'), 'dst', o.out);
  }
  function markSel() {
    $('scrEdit').querySelectorAll('.re').forEach((x) => x.classList.toggle('on', +x.dataset.i === selSlice));
    $('scrEdit').querySelectorAll('.se-sl').forEach((x) => x.classList.toggle('on', +x.dataset.i === selSlice));
  }
  function startDrag(e, o, i, key, space, box) {
    e.preventDefault();
    if (!o.slices.length) o.slices = [fullSlice(o)];
    selSlice = i; markSel();
    const s = o.slices[i], r0 = { ...s[key] };
    const resizing = e.target.classList.contains('re-h');
    const bw = box.clientWidth, bh = box.clientHeight, x0 = e.clientX, y0 = e.clientY;
    const snapT = Math.max(space.w, space.h) * 0.012;
    const edgesX = [0, space.w], edgesY = [0, space.h];
    o.slices.forEach((t, j) => { if (j !== i) { edgesX.push(t[key].x, t[key].x + t[key].w); edgesY.push(t[key].y, t[key].y + t[key].h); } });
    const snap = (v, list) => { for (const q of list) if (Math.abs(v - q) < snapT) return q; return v; };
    dragging = true;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const dx = ((ev.clientX - x0) / bw) * space.w, dy = ((ev.clientY - y0) / bh) * space.h;
      const r = s[key];
      if (resizing) {
        r.w = Math.max(16, Math.round(snap(r0.x + r0.w + dx, edgesX) - r0.x));
        r.h = Math.max(16, Math.round(snap(r0.y + r0.h + dy, edgesY) - r0.y));
      } else {
        let x = r0.x + dx, y = r0.y + dy;
        const sx = snap(x, edgesX), sx2 = snap(x + r0.w, edgesX);
        x = sx !== x ? sx : sx2 !== x + r0.w ? sx2 - r0.w : x;
        const sy = snap(y, edgesY), sy2 = snap(y + r0.h, edgesY);
        y = sy !== y ? sy : sy2 !== y + r0.h ? sy2 - r0.h : y;
        r.x = Math.round(x); r.y = Math.round(y);
      }
      el.style.left = (r.x / space.w) * 100 + '%'; el.style.top = (r.y / space.h) * 100 + '%';
      el.style.width = (r.w / space.w) * 100 + '%'; el.style.height = (r.h / space.h) * 100 + '%';
      const row = $('scrEdit').querySelector(`.se-sl[data-i="${i}"]`);
      ['x', 'y', 'w', 'h'].forEach((k) => { const inp = row?.querySelector(`[data-s="${key}.${k}"]`); if (inp) inp.value = r[k]; });
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); dragging = false; save(); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  function openOutput(o) {
    if (window.projApp?.openOutput) { window.projApp.openOutput(o.id, o.monitor || 'auto').then((r) => toast(r?.where ? `“${o.name}” aberta em ${r.where}` : `“${o.name}” aberta`)).catch((e) => toast(e.message)); return; }
    const w = window.open('/output.html?id=' + encodeURIComponent(o.id), 'out-' + o.id, 'popup,width=960,height=' + Math.round(960 * o.out.h / o.out.w));
    if (!w) return toast('O navegador bloqueou a janela. Libere pop-ups para este endereço.');
    toast('Arraste a janela para o telão e clique duas vezes nela para tela cheia');
  }
}
