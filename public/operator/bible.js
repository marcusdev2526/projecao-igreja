// Tela da Bíblia: grade de livros, capítulos e versículos, lista com versões, favoritos, histórico e busca rápida
import { BOOKS, GROUPS, refText, bookName, findBook } from '/shared/bible.js';

export function initBibleView({ api, cmd, toast, esc, getLive, getService, openService, loadVersions, onState, itemBadge = () => '', openItem = () => {} }) {
  const $ = (id) => document.getElementById(id);
  const st = { book: 43, chapter: 3, verses: [], second: new Map(), chapters: 21, favs: [], focus: null, versions: [] };
  const isFav = (b, c, v) => st.favs.some((f) => f.book === b && f.chapter === c && f.verse === v);
  const visible = () => !$('bibleView').hidden;

  // ---------- Troca de tela: Culto | Bíblia ----------
  function setView(v) {
    if (v !== 'biblia') v = 'inicio';
    document.querySelectorAll('#viewSeg button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
    document.querySelector('main.cols').hidden = v === 'biblia';
    $('bibleView').hidden = v !== 'biblia';
    if (v === 'biblia') {
      if (!st.verses.length) {
        const l = getLive();
        if (l?.kind === 'bible' && l.bible) loadChapter(l.bible.book, l.bible.chapter, { focus: l.slide?.verse });
        else loadChapter(st.book, st.chapter);
      }
      document.activeElement?.blur?.();
      renderSvc();
    }
  }
  $('viewSeg').onclick = (e) => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); };
  setTimeout(() => setView('inicio'), 0);

  // ---------- Grade de livros ----------
  $('bvBooks').innerHTML = BOOKS.map((b) => `<button class="book g-${b.group}" data-b="${b.n}" title="${esc(b.pt)}"><b>${esc(b.short)}</b><span>${esc(b.pt)}</span></button>`).join('');
  $('bvLegend').innerHTML = Object.entries(GROUPS).map(([k, n]) => `<span><i class="g-${k}"></i>${esc(n)}</span>`).join('');
  $('bvBooks').onclick = (e) => {
    const b = e.target.closest('.book');
    if (b) loadChapter(+b.dataset.b, 1);
  };

  // ---------- Capítulo ----------
  async function loadChapter(book, chapter, { focus = null, project = false } = {}) {
    const main = $('bibleMain').value || getLive()?.bibleMain;
    const second = $('bibleSecond').value;
    const [a, b] = await Promise.all([
      api(`/api/bible/chapter?v=${encodeURIComponent(main)}&book=${book}&chapter=${chapter}`),
      second ? api(`/api/bible/chapter?v=${encodeURIComponent(second)}&book=${book}&chapter=${chapter}`) : { verses: [] },
    ]);
    if (!a.verses.length) return toast('Capítulo não encontrado nesta versão');
    Object.assign(st, { book, chapter, verses: a.verses, chapters: a.chapters, second: new Map(b.verses.map((v) => [v.verse, v.text])), focus });
    render();
    if (focus) scrollTo(focus);
    if (project) cmd({ type: 'bible', book, chapter, verse: focus || 1 });
  }

  function render() {
    const { book, chapter } = st;
    $('bvRef').textContent = refText(book, chapter);
    document.querySelectorAll('#bvBooks .book').forEach((el) => el.classList.toggle('on', +el.dataset.b === book));
    $('bvChInfo').textContent = `· ${bookName(book)} tem ${st.chapters}`;
    $('bvVsInfo').textContent = `· ${st.verses.length} no capítulo ${chapter}`;
    $('bvChaps').innerHTML = Array.from({ length: st.chapters }, (_, i) => `<button data-c="${i + 1}" class="${i + 1 === chapter ? 'on' : ''}">${i + 1}</button>`).join('');
    $('bvVerses').innerHTML = st.verses.map((v) => `<button data-v="${v.verse}">${v.verse}</button>`).join('');
    $('bvList').innerHTML = st.verses
      .map((v) => {
        const en = st.second.get(v.verse);
        const fav = isFav(book, chapter, v.verse);
        return `<div class="vrow" draggable="true" data-v="${v.verse}"><span class="n">${v.verse}</span><div class="t">${esc(v.text)}${en ? `<div class="en">${esc(en)}</div>` : ''}</div>
          <div class="vacts"><button class="vadd ${inSvc(book, chapter, v.verse) ? 'on' : ''}" data-add="${v.verse}" title="${inSvc(book, chapter, v.verse) ? 'Já está na projeção do culto' : 'Pôr na projeção do culto (para passar depois)'}">${inSvc(book, chapter, v.verse) ? '✓' : '+'}</button>
          <button class="star ${fav ? 'on' : ''}" data-star="${v.verse}" title="Favorito">${fav ? '★' : '☆'}</button></div></div>`;
      })
      .join('');
    const info = (code) => st.versions.find((x) => x.code === code);
    const lic = [info($('bibleMain').value), info($('bibleSecond').value)].filter(Boolean).map((v) => `<b>${esc(v.code)}</b> · ${esc(v.license && v.license.includes(v.name) ? v.license : v.name + (v.license ? ' · ' + v.license : ''))}`);
    $('bvLic').innerHTML = lic.join('<br>');
    markLive();
  }
  const scrollTo = (v) => {
    const row = document.querySelector(`#bvList .vrow[data-v="${v}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'center' });
    row.classList.add('flash');
    setTimeout(() => row.classList.remove('flash'), 1200);
  };

  // Destaca o que está no telão
  function markLive() {
    const l = getLive();
    const on = l?.kind === 'bible' && l.bible?.book === st.book && l.bible?.chapter === st.chapter;
    const nums = new Set(on ? (l.slide?.verses || []).map((v) => v.n) : []);
    document.querySelectorAll('#bvList .vrow').forEach((r) => r.classList.toggle('live', nums.has(+r.dataset.v)));
    document.querySelectorAll('#bvVerses button').forEach((b) => b.classList.toggle('live', nums.has(+b.dataset.v)));
    document.querySelectorAll('#bvPer button').forEach((b) => b.classList.toggle('on', +b.dataset.v === (l?.biblePer || 1)));
    $('bvBlack').classList.toggle('on', !!l?.black);
    $('bvClear').classList.toggle('on', !!l?.clear);
    $('bvFreeze').classList.toggle('on', !!l?.frozen);
    $('bvFreeze').textContent = l?.frozen ? '❄ Soltar' : '❄ Congelar';
    return on;
  }
  let lastLive = '';
  onState((s) => {
    if (!visible()) return;
    const on = markLive();
    const key = s.kind === 'bible' && s.bible ? `${s.bible.book}:${s.bible.chapter}:${s.index}` : '';
    if (on && key !== lastLive) document.querySelector('#bvList .vrow.live')?.scrollIntoView({ block: 'nearest' });
    lastLive = key;
  });

  $('bvChaps').onclick = (e) => e.target.dataset.c && loadChapter(st.book, +e.target.dataset.c);
  $('bvVerses').onclick = (e) => {
    const v = +e.target.dataset.v;
    if (!v) return;
    scrollTo(v);
    project(v);
  };
  const project = (verse) => {
    const l = getLive();
    const same = l?.kind === 'bible' && l.bible?.book === st.book && l.bible?.chapter === st.chapter;
    // acha a tela que tem ESTE versículo (versículo longo ocupa 2 telas, então não dá para calcular pela posição)
    const idx = same ? l.slides.findIndex((s) => Array.isArray(s.vs) && s.vs.includes(verse)) : -1;
    if (same && idx >= 0) cmd({ type: 'goto', index: idx });
    else cmd({ type: 'bible', book: st.book, chapter: st.chapter, verse });
    st.focus = verse;
  };
  $('bvList').onclick = async (e) => {
    const add = e.target.closest('[data-add]');
    if (add) return addVerse(+add.dataset.add, { from: add.closest('.vrow') });
    const star = e.target.closest('[data-star]');
    if (star) {
      st.favs = await api('/api/bible/favorites', { method: 'POST', body: { book: st.book, chapter: st.chapter, verse: +star.dataset.star } });
      const on = isFav(st.book, st.chapter, +star.dataset.star);
      star.classList.toggle('on', on);
      star.textContent = on ? '★' : '☆';
      return toast(on ? 'Adicionado aos favoritos' : 'Removido dos favoritos');
    }
    const row = e.target.closest('.vrow');
    if (row) project(+row.dataset.v);
  };

  // Capítulo anterior / próximo (passa de um livro para o outro)
  $('bvPrevCh').onclick = async () => {
    if (st.chapter > 1) return loadChapter(st.book, st.chapter - 1);
    if (st.book > 1) {
      const main = $('bibleMain').value;
      const { chapters } = await api(`/api/bible/chapter?v=${encodeURIComponent(main)}&book=${st.book - 1}&chapter=1`);
      loadChapter(st.book - 1, chapters);
    }
  };
  $('bvNextCh').onclick = () => {
    if (st.chapter < st.chapters) loadChapter(st.book, st.chapter + 1);
    else if (st.book < 66) loadChapter(st.book + 1, 1);
  };

  // ---------- Versões e versículos por slide ----------
  const changeVersions = (e) => {
    // última opção da lista: abre a janela para baixar mais versões
    if (e?.target?.value === '__more') {
      e.target.value = e.target.id === 'bibleMain' ? getLive()?.bibleMain || e.target.options[0].value : getLive()?.bibleSecond || '';
      return document.getElementById('bibleImportBtn').click();
    }
    cmd({ type: 'bible-versions', main: $('bibleMain').value, second: $('bibleSecond').value });
    setTimeout(() => loadChapter(st.book, st.chapter, { focus: st.focus }), 120);
  };
  $('bibleMain').onchange = changeVersions;
  $('bibleSecond').onchange = changeVersions;
  $('bvPer').onclick = (e) => e.target.dataset.v && cmd({ type: 'bible-per', value: +e.target.dataset.v });

  // ---------- Controles do telão ----------
  $('bvPrev').onclick = () => cmd({ type: 'prev' });
  $('bvNext').onclick = () => cmd({ type: 'next' });
  $('bvBlack').onclick = () => cmd({ type: 'black' });
  $('bvClear').onclick = () => cmd({ type: 'clear' });
  $('bvFreeze').onclick = () => cmd({ type: 'freeze' });
  $('bvAdd').onclick = async () => {
    const svc = getService();
    if (!svc) return;
    const l = getLive();
    const same = l?.kind === 'bible' && l.bible?.book === st.book && l.bible?.chapter === st.chapter;
    const verse = st.focus || (same && l.slide?.verse) || 1;
    addVerse(verse);
  };

  // ---------- Projeção do culto (mini, à direita) ----------
  const bibleOf = (it) => { try { return JSON.parse(it.text || '{}'); } catch { return {}; } };
  function inSvc(b, c, v) {
    return !!getService()?.items.some((it) => it.kind === 'bible' && (({ book, chapter, verse }) => book === b && chapter === c && verse === v)(bibleOf(it)));
  }
  // entra no fim do bloco "Palavra" (se o culto tiver), senão no fim do culto
  // pos: índice na lista do culto onde entra (arrastando); sem pos: fim do bloco Palavra / fim do culto
  async function addVerse(verse, { pos = null, from = null } = {}) {
    const svc = getService();
    if (!svc) return toast('Abra um culto primeiro');
    const ref = refText(st.book, st.chapter, verse);
    if (inSvc(st.book, st.chapter, verse)) return toast(`${ref} já está na projeção`);
    const { id } = await api(`/api/services/${svc.id}/items`, { method: 'POST', body: { kind: 'bible', title: ref, text: JSON.stringify({ book: st.book, chapter: st.chapter, verse }) } });
    flyTo(from);
    const ids = svc.items.map((i) => i.id);
    const word = svc.items.findIndex((i) => i.kind === 'block' && /palavra|prega|mensagem|ministra/i.test(i.title || ''));
    if (pos != null && pos < ids.length) {
      ids.splice(pos, 0, id);
      await api(`/api/services/${svc.id}/reorder`, { method: 'POST', body: { ids } }).catch(() => {});
    } else if (pos == null && word >= 0) {
      let end = word + 1;
      while (end < svc.items.length && svc.items[end].kind !== 'block') end++;
      ids.splice(end, 0, id);
      await api(`/api/services/${svc.id}/reorder`, { method: 'POST', body: { ids } }).catch(() => {});
    }
    await openService(svc.id);
    flashId = id;
    renderSvc();
    render();
    toast(`${ref} está na projeção do culto`);
  }
  let flashId = null;
  // o versículo "voa" até a coluna da projeção
  function flyTo(el) {
    if (!el || $('bibleView').classList.contains('svc-min') && !$('bvSvc')) return;
    const a = el.getBoundingClientRect(), b = $('bvSvcList').getBoundingClientRect();
    const g = document.createElement('div');
    g.className = 'bv-fly';
    g.textContent = refText(st.book, st.chapter, +el.dataset.v);
    Object.assign(g.style, { left: a.left + 'px', top: a.top + 'px', width: a.width + 'px' });
    document.body.appendChild(g);
    requestAnimationFrame(() => {
      Object.assign(g.style, { left: b.left + 8 + 'px', top: Math.min(b.bottom - 40, b.top + 12 + (getService()?.items.length || 0) * 38) + 'px', width: Math.max(120, b.width - 16) + 'px', opacity: '.2', transform: 'scale(.9)' });
    });
    setTimeout(() => g.remove(), 650);
  }
  // ---------- Arrastar o versículo para a projeção ----------
  let dragV = null;
  $('bvList').addEventListener('dragstart', (e) => {
    const row = e.target.closest('.vrow');
    if (!row) return;
    dragV = +row.dataset.v;
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('text/plain', refText(st.book, st.chapter, dragV));
    const g = document.createElement('div');
    g.className = 'bv-drag';
    g.textContent = refText(st.book, st.chapter, dragV);
    document.body.appendChild(g);
    e.dataTransfer.setDragImage(g, 20, 16);
    setTimeout(() => g.remove(), 0);
    row.classList.add('dragging');
    $('bvSvc').classList.add('drop-ready');
  });
  $('bvList').addEventListener('dragend', (e) => {
    e.target.closest('.vrow')?.classList.remove('dragging');
    $('bvSvc').classList.remove('drop-ready', 'drop-over');
    dropLine.remove();
    dragV = null;
  });
  const dropLine = document.createElement('div');
  dropLine.className = 'bvs-drop';
  // posição de soltar: entre os itens (linha roxa mostra onde entra)
  function dropPos(e) {
    const rows = [...$('bvSvcList').querySelectorAll('.bvs-it, .bvs-block')];
    const svc = getService();
    for (const r of rows) {
      const rc = r.getBoundingClientRect();
      if (e.clientY < rc.top + rc.height / 2) {
        const id = +r.dataset.id;
        return { el: r, idx: svc.items.findIndex((i) => i.id === id) };
      }
    }
    return { el: null, idx: svc?.items.length ?? 0 };
  }
  $('bvSvc').addEventListener('dragover', (e) => {
    if (dragV == null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    $('bvSvc').classList.add('drop-over');
    if ($('bibleView').classList.contains('svc-min')) return;
    const { el } = dropPos(e);
    if (el) el.before(dropLine); else $('bvSvcList').append(dropLine);
  });
  $('bvSvc').addEventListener('dragleave', (e) => { if (!$('bvSvc').contains(e.relatedTarget)) { $('bvSvc').classList.remove('drop-over'); dropLine.remove(); } });
  $('bvSvc').addEventListener('drop', (e) => {
    if (dragV == null) return;
    e.preventDefault();
    const v = dragV;
    const min = $('bibleView').classList.contains('svc-min');
    const { idx } = min ? { idx: null } : dropPos(e);
    dropLine.remove();
    $('bvSvc').classList.remove('drop-ready', 'drop-over');
    addVerse(v, { pos: idx });
  });
  // começo do texto de cada leitura (para saber qual é sem abrir)
  const vtCache = new Map();
  const loadingCh = new Set();
  function verseText({ book, chapter, verse }) {
    const k = `${book}:${chapter}`;
    if (book === st.book && chapter === st.chapter && st.verses.length) vtCache.set(k, st.verses);
    const vs = vtCache.get(k);
    if (vs) return vs.find((v) => v.verse === verse)?.text || '';
    if (!loadingCh.has(k)) {
      loadingCh.add(k);
      api(`/api/bible/chapter?v=${encodeURIComponent($('bibleMain').value || getLive()?.bibleMain || '')}&book=${book}&chapter=${chapter}`)
        .then((r) => { vtCache.set(k, r.verses || []); renderSvc(); }).catch(() => {});
    }
    return '';
  }
  const BLOCK_C = { abertura: '#5fd0b8', louvor: '#ff9a62', palavra: '#b88cff', ofertas: '#f0c654', avisos: '#7fa8e8', outro: '#9aa3ae' };
  function renderSvc() {
    const svc = getService();
    $('bvSvcName').textContent = svc ? svc.title : '';
    if (!svc) { $('bvSvcList').innerHTML = ''; return; }
    const l = getLive();
    const items = svc.items;
    const nBible = items.filter((i) => i.kind === 'bible').length;
    $('bvSvcFoot').hidden = nBible > 2;
    $('bvSvcList').innerHTML = items.length ? items.map((it) => {
      if (it.kind === 'block') return `<div class="bvs-block" data-id="${it.id}" style="--bc:${BLOCK_C[bibleOf(it).color] || BLOCK_C.outro}">${esc(it.title)}</div>`;
      const isB = it.kind === 'bible';
      const b = isB ? bibleOf(it) : null;
      const here = isB && b.book === st.book && b.chapter === st.chapter;
      const title = it.kind === 'song' ? it.song_title : it.title || 'Aviso';
      const prev = isB ? verseText(b) : '';
      return `<div class="bvs-it ${isB ? 'bib' : ''} ${l?.itemId === it.id ? 'live' : ''} ${here ? 'here' : ''} ${flashId === it.id ? 'new' : ''}" data-id="${it.id}" title="${isB ? 'Clique: abre o texto · ▶ projeta agora' : 'Clique: abre no Início · ▶ projeta agora'}">
        ${itemBadge(it)}<span class="t">${esc(title)}${prev ? `<small>${esc(prev)}</small>` : ''}</span>
        <button class="go" data-go="${it.id}" title="Projetar agora">▶</button>
        ${isB ? `<button class="x" data-del="${it.id}" title="Tirar da projeção">×</button>` : ''}</div>`;
    }).join('') : '<div class="bvs-empty">O culto ainda está vazio.</div>';
    flashId = null;
  }
  $('bvSvcList').onclick = async (e) => {
    const row = e.target.closest('.bvs-it');
    if (!row) return;
    const id = +row.dataset.id;
    const it = getService()?.items.find((x) => x.id === id);
    if (!it) return;
    if (e.target.closest('[data-del]')) {
      await api('/api/items/' + id, { method: 'DELETE' });
      await openService(getService().id);
      renderSvc(); render();
      return;
    }
    if (e.target.closest('[data-go]')) {
      cmd({ type: 'item', id });
      if (it.kind === 'bible') { const b = bibleOf(it); loadChapter(b.book, b.chapter, { focus: b.verse }); }
      return;
    }
    // clique: Bíblia abre o capítulo no versículo (aí é só clicar no versículo); o resto abre no Início
    if (it.kind === 'bible') { const b = bibleOf(it); loadChapter(b.book, b.chapter, { focus: b.verse }); }
    else openItem(id);
  };
  document.addEventListener('service-opened', () => { if (visible()) { renderSvc(); render(); } });
  onState(() => { if (visible()) renderSvc(); });
  // recolher / abrir (lembra)
  const svcMin = (v) => {
    if (v != null) try { localStorage.setItem('bvSvcMin', v ? '1' : ''); } catch {}
    let m = false; try { m = localStorage.getItem('bvSvcMin') === '1'; } catch {}
    $('bibleView').classList.toggle('svc-min', m);
    $('bvSvcTg').title = m ? 'Abrir a projeção do culto' : 'Recolher a projeção do culto';
    return m;
  };
  $('bvSvcTg').onclick = () => svcMin(!$('bibleView').classList.contains('svc-min'));
  $('bvSvc').addEventListener('dblclick', (e) => { if ($('bibleView').classList.contains('svc-min') && !e.target.closest('button')) svcMin(false); });
  svcMin();

  // ---------- Busca ----------
  async function search(q) {
    q = q.trim();
    if (!q) return;
    const main = $('bibleMain').value;
    const r = await api(`/api/bible/search?v=${encodeURIComponent(main)}&q=${encodeURIComponent(q)}`);
    if (r.ref) {
      hidePop();
      await loadChapter(r.ref.book, r.ref.chapter, { focus: r.ref.verse || 1, project: true });
      $('bvQ').select();
      return;
    }
    showPop(`${r.hits.length}${r.hits.length === 80 ? '+' : ''} resultado(s) para "${q}"`, r.hits, q);
  }
  $('bvQ').onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); search($('bvQ').value); }
    if (e.key === 'Escape') { $('bvQ').value = ''; hidePop(); $('bvQ').blur(); }
  };

  // ---------- Favoritos / Histórico / Resultados ----------
  const mark = (text, q) => {
    let out = esc(text);
    if (!q) return out;
    for (const w of q.split(/\s+/).filter((x) => x.length > 2)) {
      const re = new RegExp(`(${w.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').split('').map((c) => (/[a-z]/i.test(c) ? `[${c}${accentsOf(c)}]` : c)).join('')})`, 'gi');
      out = out.replace(re, '<mark>$1</mark>');
    }
    return out;
  };
  const ACC = { a: 'áàâãä', e: 'éèêë', i: 'íìîï', o: 'óòôõö', u: 'úùûü', c: 'ç' };
  const accentsOf = (c) => ACC[c.toLowerCase()] || '';
  async function showPop(title, items, q) {
    $('bvPopTitle').textContent = title;
    const texts = await Promise.all(items.map(async (h) => h.text ?? null));
    $('bvPopList').innerHTML = items.length
      ? items.map((h, i) => `<button class="hitrow" data-b="${h.book}" data-c="${h.chapter}" data-v="${h.verse}"><b>${esc(refText(h.book, h.chapter, h.verse))}</b>${texts[i] ? `<span>${mark(texts[i], q)}</span>` : ''}</button>`).join('')
      : '<div class="empty">Nada por aqui ainda</div>';
    $('bvPop').hidden = false;
  }
  const hidePop = () => ($('bvPop').hidden = true);
  $('bvPopClose').onclick = hidePop;
  $('bvPopList').onclick = (e) => {
    const h = e.target.closest('.hitrow');
    if (!h) return;
    hidePop();
    loadChapter(+h.dataset.b, +h.dataset.c, { focus: +h.dataset.v, project: true });
  };
  $('bvFavBtn').onclick = async () => {
    st.favs = await api('/api/bible/favorites');
    showPop(`Favoritos (${st.favs.length})`, st.favs);
  };
  $('bvHistBtn').onclick = async () => showPop('Últimos projetados', await api('/api/bible/history'));

  // ---------- Digitar e ir (como no Holyrics) ----------
  // Na tela da Bíblia, qualquer letra abre a caixa: "rm" → Romanos, espaço/número → capítulo, espaço → versículo, Enter projeta.
  const Q = { on: false, step: 'livro', book: '', bookN: null, ch: '', v: '' };
  const qHint = () => document.querySelector('#bvQuick .qk-hint');
  function quickOpen(first) {
    Object.assign(Q, { on: true, step: 'livro', book: '', bookN: null, ch: '', v: '' });
    $('bvQuick').hidden = false;
    quickKey(first);
  }
  const quickClose = () => { Q.on = false; $('bvQuick').hidden = true; };
  async function toChapterStep() {
    Q.step = 'cap';
    if (st.book !== Q.bookN) await loadChapter(Q.bookN, 1);
    quickPaint();
  }
  async function toVerseStep() {
    const c = +Q.ch || 1;
    Q.ch = String(Math.min(c, st.chapters || c));
    Q.step = 'vers';
    if (st.book !== Q.bookN || st.chapter !== +Q.ch) await loadChapter(Q.bookN, +Q.ch);
    quickPaint();
  }
  async function quickGo() {
    if (Q.step === 'livro' && !Q.bookN) { const t = Q.book; quickClose(); $('bvQ').value = t; return search(t); } // não é livro: busca no texto
    if (!Q.bookN) return;
    const ch = Math.min(+Q.ch || 1, st.book === Q.bookN ? st.chapters || 999 : 999);
    const v = Math.max(1, +Q.v || 1);
    quickClose();
    await loadChapter(Q.bookN, ch, { focus: v, project: true });
  }
  function quickKey(k) {
    if (k === 'Escape') return quickClose();
    if (k === 'Enter') return quickGo();
    if (k === 'Backspace') {
      if (Q.step === 'vers') { if (Q.v) Q.v = Q.v.slice(0, -1); else Q.step = 'cap'; }
      else if (Q.step === 'cap') { if (Q.ch) Q.ch = Q.ch.slice(0, -1); else Q.step = 'livro'; }
      else { Q.book = Q.book.slice(0, -1); if (!Q.book) return quickClose(); }
      if (Q.step === 'livro') Q.bookN = findBook(Q.book)?.n || null;
      return quickPaint();
    }
    const sep = k === ' ' || k === ':' || k === '.' || k === ',' || k === 'Tab';
    if (Q.step === 'livro') {
      if (sep) return Q.bookN ? toChapterStep() : quickPaint();
      // número depois das letras = capítulo ("rm8" → Romanos 8); 1/2/3 no começo = 1 Samuel, 2 Reis…
      if (/^\d$/.test(k) && Q.book && /\p{L}/u.test(Q.book) && Q.bookN) { Q.ch = k; return toChapterStep(); }
      if (k.length === 1 && /[\p{L}\d]/u.test(k)) { Q.book += k; Q.bookN = findBook(Q.book)?.n || null; }
      return quickPaint();
    }
    if (Q.step === 'cap') {
      if (sep) return toVerseStep();
      if (/^\d$/.test(k) && Q.ch.length < 3) {
        Q.ch += k;
        // não cabe mais um dígito (ex.: Rute tem 4 capítulos): já vai para o versículo
        if (st.chapters && +Q.ch * 10 > st.chapters) return toVerseStep();
      }
      return quickPaint();
    }
    if (Q.step === 'vers') {
      if (/^\d$/.test(k) && Q.v.length < 3) {
        Q.v += k;
        if (+Q.v > st.verses.length) Q.v = String(st.verses.length);
      }
      return quickPaint();
    }
  }
  function quickPaint() {
    const b = Q.bookN ? bookName(Q.bookN) : '';
    const cur = (step) => (Q.step === step ? 'cur' : '');
    const vtext = Q.step === 'vers' && Q.v ? st.verses.find((x) => x.verse === +Q.v)?.text || '' : '';
    document.querySelector('#bvQuick .qk-box').innerHTML = `
      <div class="qk-row ${cur('livro')}"><span>Livro</span><b>${Q.bookN ? esc(b) : `<i>${esc(Q.book)}</i>`}</b></div>
      <div class="qk-row ${cur('cap')}"><span>Capítulo</span><b>${esc(Q.ch) || (Q.step === 'cap' ? '<i>_</i>' : '')}</b></div>
      <div class="qk-row ${cur('vers')}"><span>Versículo</span><b>${esc(Q.v) || (Q.step === 'vers' ? '<i>_</i>' : '')}</b></div>
      ${vtext ? `<p class="qk-text">${esc(vtext)}</p>` : ''}`;
    qHint().textContent = Q.step === 'livro'
      ? (Q.bookN ? `Espaço ou número: capítulo · Enter: ${b} 1` : Q.book.length > 2 ? `Nenhum livro com "${Q.book}" · Enter busca no texto da Bíblia` : 'Digite as primeiras letras do livro (ex.: rm, g, jo, 1co)')
      : Q.step === 'cap' ? `Capítulos: ${st.chapters || '…'} · Espaço: versículo · Enter projeta o versículo 1`
      : `Versículos: ${st.verses.length} · Enter projeta · Backspace volta`;
  }
  $('bvQuick').addEventListener('mousedown', (e) => { if (e.target.id === 'bvQuick') quickClose(); });
  document.addEventListener('keydown', (e) => {
    if (visible() && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); quickClose(); $('bvQ').focus(); $('bvQ').select(); return; }
    if (!visible() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (Q.on) {
      if (e.key.length === 1 || ['Enter', 'Escape', 'Backspace', 'Tab'].includes(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); quickKey(e.key); }
      return;
    }
    if (e.target.closest('input, textarea, select, dialog[open]')) return;
    if (e.key.length === 1 && /[\p{L}\p{N}]/u.test(e.key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      quickOpen(e.key);
    }
  }, true);

  // versões instaladas (licenças) e favoritos
  (async () => {
    st.versions = await api('/api/bible/versions');
    st.favs = await api('/api/bible/favorites');
  })();
  const _lv = loadVersions;
  return { setView, reloadVersions: async () => { await _lv(); st.versions = await api('/api/bible/versions'); } };
}
