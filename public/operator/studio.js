// Estúdio de design: monta fundos animados em camadas (gerador + cores + mistura + opacidade…)
// e salva como tema. Também é aberto pelo editor de tema (aba "Design animado").
import { createStage, slideHTML } from '/shared/render.js';
import { newCustomTheme } from '/shared/themes.js';
import { GENERATORS, PALETTES, BLENDS, NAME_SHAPES, PRESETS, newLayer, genName, designFromText, randomDesign, mountDesign } from '/shared/designs.js';

const SAMPLE = { lines: [{ pt: '^santo é o^ *SENHOR*' }, { pt: '~Deus todo-poderoso~' }] };
const POS_TYPES = ['raios', 'tunel', 'cruz', 'nomes'];
const clone = (o) => JSON.parse(JSON.stringify(o));

export function initStudio({ api, cmd, toast, esc, getLive, loadThemes, openThemeEditor }) {
  const $ = (id) => document.getElementById(id);
  let draft = null, sel = null, stage = null, onDone = null;
  const layers = () => draft.bg.layers;

  $('dzAddType').innerHTML = GENERATORS.map(([v, n]) => `<option value="${v}">${esc(n)}</option>`).join('');

  // modelos: miniaturas paradas (leves)
  let presetsBuilt = false;
  function buildPresets() {
    if (presetsBuilt) return;
    presetsBuilt = true;
    $('dzPresets').innerHTML = PRESETS.map(([n], i) => `<button class="dz-pre" data-i="${i}"><span class="dz-pre-v"><span class="dz-pre-h"></span></span><span class="dz-pre-n">${esc(n)}</span></button>`).join('');
    $('dzPresets').querySelectorAll('.dz-pre').forEach((b) => {
      const h = b.querySelector('.dz-pre-h');
      requestAnimationFrame(() => mountDesign(h, PRESETS[+b.dataset.i][1](), { live: false }));
    });
  }
  $('dzPresets').onclick = (e) => {
    const b = e.target.closest('.dz-pre');
    if (!b) return;
    const [n, f] = PRESETS[+b.dataset.i];
    draft.bg.layers = f();
    if (!$('dzName').value.trim() || $('dzName').value === 'Novo design' || $('dzName').dataset.auto === '1') { $('dzName').value = n; $('dzName').dataset.auto = '1'; }
    sel = layers()[layers().length - 1]?.id;
    paint(true);
  };

  function arValue() {
    const a = draft.ar || 'auto';
    const r = a === 'auto' ? +getLive()?.aspect || 16 / 9 : +a;
    return Math.min(6, Math.max(0.3, r || 16 / 9));
  }
  function paintStage(full) {
    const r = arValue();
    $('dzWrap').style.setProperty('--dz-ar', r);
    if (!stage) stage = createStage($('dzStage'), { live: true });
    const bgEl = stage.el.querySelector('.bg');
    if (full || !bgEl._design) {
      stage.themeKey = null;
      stage.setTheme('studio', clone({ ...draft, name: 'studio' }));
    } else bgEl._design.update(clone(layers()));
    stage.show($('dzLyric').checked ? slideHTML(SAMPLE, 'pt', { style: 'arte' }) : '', { animate: false });
  }

  function swatch(L) { return `linear-gradient(135deg, ${(L.colors || []).join(', ')})`; }
  function paintList() {
    const ls = layers();
    $('dzList').innerHTML = ls.length ? ls.slice().reverse().map((L) => `<div class="dz-row ${L.id === sel ? 'on' : ''} ${L.hidden ? 'off' : ''}" data-id="${L.id}">
        <button class="dz-eye" data-a="eye" title="${L.hidden ? 'Mostrar' : 'Esconder'}">${L.hidden ? '◌' : '●'}</button>
        <span class="dz-sw" style="background:${swatch(L)}"></span>
        <span class="dz-nm"><b>${esc(genName(L.type))}</b><small>${esc(BLENDS.find((b) => b[0] === L.blend)?.[1] || 'Normal')} · ${+(L.opacity ?? 100)}%</small></span>
        <span class="dz-ra">
          <button data-a="up" title="Subir (mais para a frente)">▲</button><button data-a="down" title="Descer (mais para trás)">▼</button>
          <button data-a="dup" title="Duplicar">⧉</button><button data-a="del" title="Excluir camada">✕</button>
        </span></div>`).join('') : '<p class="muted small dz-empty">Sem camadas. Escolha um modelo embaixo ou adicione uma camada.</p>';
  }
  $('dzList').onclick = (e) => {
    const row = e.target.closest('.dz-row');
    if (!row) return;
    const ls = layers(), i = ls.findIndex((l) => l.id === row.dataset.id), L = ls[i];
    const a = e.target.closest('[data-a]')?.dataset.a;
    sel = L.id;
    if (a === 'eye') L.hidden = !L.hidden;
    else if (a === 'up' && i < ls.length - 1) [ls[i], ls[i + 1]] = [ls[i + 1], ls[i]];
    else if (a === 'down' && i > 0) [ls[i], ls[i - 1]] = [ls[i - 1], ls[i]];
    else if (a === 'dup') { const c = { ...clone(L), id: newLayer().id }; ls.splice(i + 1, 0, c); sel = c.id; }
    else if (a === 'del') { ls.splice(i, 1); sel = ls[Math.min(i, ls.length - 1)]?.id; }
    paint();
  };

  function range(k, label, min, max, step, unit = '%') {
    const L = cur();
    return `<label class="dz-f">${label}<span class="dz-rng"><input type="range" data-p="${k}" min="${min}" max="${max}" step="${step}" value="${L[k] ?? 100}"><output>${L[k] ?? 100}${unit}</output></span></label>`;
  }
  const cur = () => layers().find((l) => l.id === sel);
  function paintProps() {
    const L = cur();
    if (!L) { $('dzProps').innerHTML = '<p class="muted small" style="padding:14px">Selecione uma camada para ajustar.</p>'; return; }
    const palOn = (p) => JSON.stringify(p[2]) === JSON.stringify(L.colors);
    $('dzProps').innerHTML = `
      <div class="dz-h"><b>${esc(genName(L.type))}</b></div>
      <label class="dz-f">Tipo<select class="sel" data-p="type">${GENERATORS.map(([v, n]) => `<option value="${v}" ${v === L.type ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      <div class="dz-f">Cores<div class="dz-pals">${PALETTES.map((p) => `<button class="dz-pal ${palOn(p) ? 'on' : ''}" data-pal="${p[0]}" title="${esc(p[1])}" style="background:linear-gradient(135deg, ${p[2].join(',')})"></button>`).join('')}</div>
        <div class="dz-cols">${[0, 1, 2, 3].map((i) => `<input type="color" data-c="${i}" value="${esc(L.colors[i] || '#ffffff')}" title="${['Fundo / sombra', 'Meio escuro', 'Meio claro', 'Brilho'][i]}">`).join('')}</div></div>
      <label class="dz-f">Mistura<select class="sel" data-p="blend">${BLENDS.map(([v, n]) => `<option value="${v}" ${v === (L.blend || 'normal') ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      ${range('opacity', 'Opacidade', 0, 100, 1)}
      ${range('speed', 'Velocidade', 0, 300, 5)}
      ${range('scale', 'Tamanho', 30, 250, 5)}
      ${range('intensity', 'Intensidade', 10, 200, 5)}
      ${POS_TYPES.includes(L.type) ? range('x', 'Posição horizontal', 0, 100, 1) + range('y', 'Posição vertical', -20, 120, 1) : ''}
      ${L.type === 'nomes' ? `<label class="dz-f">Forma<select class="sel" data-p="shape">${NAME_SHAPES.map(([v, n]) => `<option value="${v}" ${v === (L.shape || 'arco') ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
        <label class="dz-f">Nomes (separe por vírgula)<textarea data-p="names" rows="5">${esc(L.names || '')}</textarea></label>` : ''}
      <p class="muted small dz-tip">Dica: <b>Clarear</b> soma a luz da camada com as de baixo (ótimo para raios, partículas e brilhos). <b>Multiplicar</b> escurece (bom para texto escuro em fundo claro).</p>`;
  }
  let liveT;
  $('dzProps').oninput = (e) => {
    const L = cur();
    if (!L) return;
    const t = e.target;
    if (t.dataset.c != null) { L.colors[+t.dataset.c] = t.value; $('dzProps').querySelectorAll('.dz-pal').forEach((b) => b.classList.remove('on')); }
    else if (t.dataset.p) {
      const k = t.dataset.p;
      let v = t.value;
      if (t.type === 'range') { v = +v; const o = t.parentElement.querySelector('output'); if (o) o.textContent = v + '%'; }
      if (k === 'type') { const n = newLayer(v, L.colors); Object.assign(L, { type: v, blend: n.blend, x: n.x, y: n.y }); if (v === 'nomes') { L.shape ||= 'arco'; L.names ||= n.names; } paint(); return; }
      L[k] = v;
    } else return;
    clearTimeout(liveT);
    liveT = setTimeout(() => { paintStage(); paintList(); }, t.tagName === 'TEXTAREA' ? 400 : 40);
  };
  $('dzProps').onclick = (e) => {
    const b = e.target.closest('[data-pal]');
    const L = cur();
    if (!b || !L) return;
    L.colors = PALETTES.find((p) => p[0] === b.dataset.pal)[2].slice();
    paint();
  };

  function paint(full) { paintList(); paintProps(); paintStage(full); }

  $('dzAdd').onclick = () => {
    const base = cur()?.colors;
    const L = newLayer($('dzAddType').value, base);
    layers().push(L);
    sel = L.id;
    paint();
  };
  $('dzMake').onclick = () => {
    const t = $('dzPrompt').value.trim();
    if (!t) return toast('Escreva como quer o fundo. Ex.: “raios dourados com partículas, lento”');
    draft.bg.layers = designFromText(t);
    sel = layers()[layers().length - 1]?.id;
    if ($('dzName').dataset.auto === '1' || $('dzName').value === 'Novo design') { $('dzName').value = t.slice(0, 40); $('dzName').dataset.auto = '1'; }
    paint(true);
    toast('Design criado. Ajuste as camadas como quiser.');
  };
  $('dzPrompt').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || !e.shiftKey)) { e.preventDefault(); $('dzMake').click(); } };
  $('dzRandom').onclick = () => { draft.bg.layers = randomDesign(); sel = layers()[0]?.id; paint(true); };
  $('dzName').oninput = () => ($('dzName').dataset.auto = '0');
  $('dzAr').onchange = () => { draft.ar = $('dzAr').value === 'auto' ? undefined : $('dzAr').value; paintStage(); };
  $('dzLyric').onchange = () => paintStage();

  async function save(apply) {
    if (onDone) { const f = onDone; onDone = null; f(clone(draft.bg.layers), draft.ar); $('studio').close(); return; }
    if (!layers().length) return toast('Adicione pelo menos uma camada');
    draft.name = $('dzName').value.trim() || 'Design';
    const { id } = await api('/api/themes', { method: 'POST', body: draft });
    draft.id = id;
    await loadThemes();
    if (apply) cmd({ type: 'theme', value: id });
    $('studio').close();
    toast(apply ? 'Design salvo e no telão' : 'Design salvo nos temas');
  }
  $('dzText').onclick = () => { const d = clone({ ...draft, name: $('dzName').value.trim() || 'Design' }); $('studio').close(); openThemeEditor(d); };
  $('dzSave').onclick = () => save(false);
  $('dzApply').onclick = () => save(true);
  $('dzCancel').onclick = () => { onDone = null; $('studio').close(); };
  $('studio').addEventListener('close', () => { onDone = null; const d = stage?.el.querySelector('.bg')?._design; d?.destroy(); if (stage) { stage.el.querySelector('.bg')._design = null; stage.themeKey = null; } });

  // theme = tema existente (com fundo de design) · opts.onDone = devolve as camadas para o editor de tema
  function openStudio(theme, opts = {}) {
    const base = newCustomTheme();
    draft = theme ? clone(theme) : { ...base, name: 'Novo design', bg: { ...base.bg, type: 'design', layers: PRESETS[0][1](), dim: 0 } };
    draft.bg = { ...base.bg, ...draft.bg, type: 'design' };
    if (!Array.isArray(draft.bg.layers) || !draft.bg.layers.length) draft.bg.layers = theme ? [] : PRESETS[0][1]();
    onDone = opts.onDone || null;
    $('dzName').value = draft.name || 'Novo design';
    $('dzName').dataset.auto = theme ? '0' : '1';
    $('dzName').disabled = !!onDone;
    $('dzApply').hidden = $('dzText').hidden = !!onDone;
    $('dzSave').textContent = onDone ? 'Concluir' : 'Salvar';
    $('dzAr').value = draft.ar && [...$('dzAr').options].some((o) => o.value === String(draft.ar)) ? String(draft.ar) : 'auto';
    if (draft.ar && $('dzAr').value === 'auto' && draft.ar !== 'auto') draft.ar = undefined;
    sel = layers()[layers().length - 1]?.id;
    $('studio').showModal();
    buildPresets();
    paint(true);
  }
  return { openStudio };
}
