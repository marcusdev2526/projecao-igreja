// Organização do culto: barra de comando, blocos com tempo, cronômetro, biblioteca recolhível,
import { askText } from '/operator/ask.js';
import { BOOKS, parseRef, bookName } from '/shared/bible.js';
// novo culto a partir de modelo, igreja/tela de espera e backup.

// Salva um arquivo do sistema. No aplicativo, o próprio sistema grava em Downloads › Projeção ADPC (a janela de
// download do navegador embutido às vezes não grava); no navegador, baixa normalmente.
export async function saveFile(what, url) {
  if (window.projApp) {
    const r = await fetch('/api/save/' + what, { method: 'POST' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Não deu para salvar');
    return j;
  }
  const a = document.createElement('a');
  a.href = url; a.download = '';
  document.body.appendChild(a); a.click(); a.remove();
  return null;
}
export function initOrganize(ctx) {
  const { api, cmd, toast, esc, socket, getService, openService, loadServices, getLive, renderItems } = ctx;
  const $ = (id) => document.getElementById(id);
  const pref = {
    get: (k) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } },
    set: (k, v) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch {} },
  };

  // ---------- Barra de comando ----------
  $('prevBtn').onclick = () => cmd({ type: 'prev' });
  $('nextBtn').onclick = () => cmd({ type: 'next' });
  $('logoBtn').onclick = () => cmd({ type: 'logo' });
  $('waitBtn').onclick = () => cmd({ type: 'waiting' });
  // Congelar: o público continua vendo o que está agora; você prepara o próximo e solta quando quiser
  $('freezeBtn').onclick = () => cmd({ type: 'freeze' });
  $('prepGo').onclick = () => cmd({ type: 'freeze', value: false });
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select, dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'f' || e.key === 'F') cmd({ type: 'freeze' });
    if (e.key === 'Enter' && getLive()?.frozen) cmd({ type: 'freeze', value: false });
  });

  // ---------- Cronômetro ----------
  const fmt = (ms) => {
    const t = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(t % 60).padStart(2, '0');
  };
  let lastBlock = null;
  function tick() {
    const s = getLive();
    $('tmClock').textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    if (!s) return;
    const t = s.timing || {};
    // antes: botão "Iniciar culto" · durante: o tempo do culto (clique para encerrar)
    $('tmGo').classList.toggle('on', !!t.serviceStart);
    $('tmSvc').textContent = t.serviceStart ? fmt(Date.now() - t.serviceStart) : 'Iniciar culto';
    $('tmGo').title = t.serviceStart ? 'Tempo de culto · clique para encerrar' : 'Começa a contar o tempo do culto (e de cada bloco)';
    const b = s.block;
    $('tmBlock').hidden = !b || !t.blockStart;
    if (b && t.blockStart) {
      const el = Date.now() - t.blockStart;
      const plan = (b.minutes || 0) * 60000;
      $('tmBName').textContent = b.title;
      $('tmBTime').textContent = fmt(el) + (plan ? ' / ' + b.minutes + ':00' : '');
      const over = plan && el > plan;
      $('timerCard').classList.toggle('over', !!over);
      $('tmBBar').style.width = plan ? Math.min(100, (el / plan) * 100) + '%' : '0';
      $('tmBlock').style.setProperty('--bc', ctx.BLOCK_COLORS[b.color] || ctx.BLOCK_COLORS.outro);
    } else $('timerCard').classList.remove('over');
  }
  setInterval(tick, 1000);
  $('lnPrev').onclick = () => cmd({ type: 'prev' });
  $('lnNext').onclick = () => cmd({ type: 'next' });
  // ---------- Mini Bíblia do telão congelado ----------
  // Com o telão congelado na Bíblia: passe o mouse na referência (ex.: JOÃO 3:23-24) e troque livro, capítulo e
  // versículo DO TELÃO sem sair do que você está preparando.
  const mb = document.createElement('div');
  mb.className = 'mini-bible';
  mb.hidden = true;
  mb.innerHTML = `<div class="mbb-h"><b>Bíblia no telão</b><input class="mbb-q" placeholder="jo 3 16 e Enter" autocomplete="off"><span class="muted small">Clique no versículo: vai direto para o telão</span></div>
    <div class="mbb-cols"><div class="mbb-books"></div><div class="mbb-chaps"></div><div class="mbb-verses"></div></div>`;
  document.body.appendChild(mb);
  const mbb = { book: 1, chapter: 1, cur: null, chapters: 0, hideT: 0 };
  mb.querySelector('.mbb-books').innerHTML = BOOKS.map((b) => `<button class="g-${b.group}" data-b="${b.n}" title="${b.pt}">${b.short}</button>`).join('');
  async function mbLoad(book, chapter, scrollTo) {
    mbb.book = book; mbb.chapter = chapter;
    mb.querySelectorAll('.mbb-books button').forEach((x) => x.classList.toggle('on', +x.dataset.b === book));
    mb.querySelector('.mbb-books .on')?.scrollIntoView({ block: 'nearest' });
    const r = await api(`/api/bible/chapter?book=${book}&chapter=${chapter}`).catch(() => ({ verses: [], chapters: 0 }));
    mbb.chapters = r.chapters || 0;
    mb.querySelector('.mbb-chaps').innerHTML = `<div class="mbb-t">${esc(bookName(book))}</div>` + Array.from({ length: mbb.chapters }, (_, i) => `<button data-c="${i + 1}" class="${i + 1 === chapter ? 'on' : ''}">${i + 1}</button>`).join('');
    const sc = getLive()?.screen;
    const onScreen = sc?.bible && sc.bible.book === book && sc.bible.chapter === chapter ? (sc.slides[sc.index]?.name || '').match(/:(\d+)(?:-(\d+))?/) : null;
    const [a1, a2] = onScreen ? [+onScreen[1], +(onScreen[2] || onScreen[1])] : [0, 0];
    mb.querySelector('.mbb-verses').innerHTML = `<div class="mbb-t">${esc(bookName(book))} ${chapter}</div>` + (r.verses || []).map((v) => `<button data-v="${v.verse}" class="${v.verse >= a1 && v.verse <= a2 ? 'on' : ''}"><b>${v.verse}</b>${esc(v.text)}</button>`).join('');
    (mb.querySelector('.mbb-verses .on') || (scrollTo && mb.querySelector(`.mbb-verses [data-v="${scrollTo}"]`)))?.scrollIntoView({ block: 'center' });
    mb.querySelector('.mbb-chaps .on')?.scrollIntoView({ block: 'nearest' });
  }
  function mbShow() {
    const sc = getLive()?.screen;
    if (!getLive()?.frozen || !sc?.bible) return;
    clearTimeout(mbb.hideT);
    if (!mb.hidden) return;
    const r = $('liveNav').getBoundingClientRect();
    mb.style.left = Math.max(8, Math.min(innerWidth - 780, r.left)) + 'px';
    mb.style.top = r.bottom + 6 + 'px';
    mb.style.maxHeight = Math.max(260, innerHeight - r.bottom - 20) + 'px';
    mb.hidden = false;
    mbLoad(sc.bible.book, sc.bible.chapter);
  }
  const mbHideSoon = () => { clearTimeout(mbb.hideT); mbb.hideT = setTimeout(() => { if (document.activeElement !== mb.querySelector('.mbb-q')) mb.hidden = true; }, 450); };
  $('liveNav').querySelector('.ln-cur').addEventListener('mouseenter', mbShow);
  $('liveNav').querySelector('.ln-cur').addEventListener('click', () => (mb.hidden ? mbShow() : (mb.hidden = true)));
  $('liveNav').querySelector('.ln-cur').addEventListener('mouseleave', mbHideSoon);
  mb.addEventListener('mouseenter', () => clearTimeout(mbb.hideT));
  mb.addEventListener('mouseleave', mbHideSoon);
  document.addEventListener('pointerdown', (e) => { if (!mb.hidden && !mb.contains(e.target) && !e.target.closest('#liveNav .ln-cur')) mb.hidden = true; });
  mb.addEventListener('keydown', (e) => { if (e.key === 'Escape') { mb.hidden = true; e.stopPropagation(); } });
  mb.onclick = (e) => {
    const bk = e.target.closest('[data-b]');
    if (bk) return mbLoad(+bk.dataset.b, 1);
    const ch = e.target.closest('[data-c]');
    if (ch) return mbLoad(mbb.book, +ch.dataset.c);
    const v = e.target.closest('[data-v]');
    if (v) { cmd({ type: 'screen-bible', book: mbb.book, chapter: mbb.chapter, verse: +v.dataset.v }); setTimeout(() => mbLoad(mbb.book, mbb.chapter), 250); }
  };
  mb.querySelector('.mbb-q').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const r = parseRef(e.target.value);
    if (!r) return toast('Não entendi a referência. Ex.: jo 3 16, sl 23, 1co 13 4');
    cmd({ type: 'screen-bible', book: r.book, chapter: r.chapter, verse: r.verse || 1 });
    e.target.value = '';
    setTimeout(() => mbLoad(r.book, r.chapter, r.verse), 250);
  });
  // o telão saiu da Bíblia ou descongelou: fecha
  socket.on('state', (s) => { if (!mb.hidden && !(s.frozen && s.screen?.bible)) mb.hidden = true; });
  $('lnChips').onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) cmd({ type: 'screen-goto', index: +b.dataset.i }); };
  $('tmGo').onclick = () => {
    if (!getLive()?.timing?.serviceStart) { cmd({ type: 'timer', action: 'start' }); return toast('Culto iniciado · o tempo está contando'); }
    if (confirm('Encerrar o culto?\n\nO tempo volta a zero e o telão fica só com a logo. A lista do culto continua salva.')) cmd({ type: 'timer', action: 'reset', endService: true });
  };
  socket.on('state', (s) => {
    $('logoBtn').classList.toggle('on', !!s.logo);
    $('waitBtn').classList.toggle('on', !!s.waiting);
    $('freezeBtn').classList.toggle('on', !!s.frozen);
    $('freezeBtn').querySelector('span').textContent = s.frozen ? 'Soltar no telão (Enter)' : 'Congelar';
    $('frozenBadge').hidden = !s.frozen;
    $('frozenBadge').lastChild.textContent = s.rehearsal ? 'ENSAIO · o telão está parado' : 'TELÃO CONGELADO · o público vê isto';
    // congelado: aparecem dois monitores — Preparado (o que vai entrar) e No telão (o que o público vê)
    $('prepMon').hidden = !s.frozen;
    $('liveLbl').hidden = !s.frozen;
    $('pvFrame').classList.toggle('dual', !!s.frozen);
    if (s.frozen && !$('prepPreview').src) $('prepPreview').src = '/screen.html?embed&real';
    document.body.classList.toggle('is-frozen', !!s.frozen);
    // faixa de aviso em TODAS as telas (Início, Bíblia completa…): não dá para esquecer que está congelado
    $('frozenStrip').hidden = !s.frozen;
    $('frozenStrip').classList.toggle('reh', !!s.rehearsal);
    $('fzTitle').textContent = s.rehearsal ? 'MODO ENSAIO' : 'TELÃO CONGELADO';
    $('fzText').textContent = s.rehearsal ? 'o telão está parado; a equipe passa só na prévia e no retorno' : 'o que você passar agora não aparece para o público' + (s.screenVideo ? ' · o vídeo continua tocando no telão' : '');
    $('fzRelease').textContent = s.rehearsal ? 'Sair do ensaio' : 'Soltar no telão';
    $('screenWarn').classList.toggle('frozen', !!s.frozen);
    // Congelado com letra no telão: controle próprio do telão embaixo do monitor "No telão"
    const sc = s.frozen && s.screen?.navigable ? s.screen : null;
    $('liveNav').hidden = !sc;
    document.body.classList.toggle('screen-nav', !!sc);
    if (sc) {
      const cur = sc.slides[sc.index] || {};
      $('lnName').textContent = (cur.name || '') + (cur.parts > 1 && cur.kind !== 'bible' ? ` ${cur.part}/${cur.parts}` : '');
      $('liveNav').classList.toggle('has-mb', !!sc.bible);
      $('liveNav').querySelector('.ln-cur').title = sc.bible ? 'Passe o mouse (ou clique) para abrir a mini Bíblia e trocar o versículo no telão' : '';
      $('lnText').textContent = (cur.preview || '').replace(/[\^*~_]/g, '');
      $('lnPos').textContent = `${sc.index + 1}/${sc.total}`;
      $('lnPrev').disabled = sc.index <= 0;
      $('lnNext').disabled = sc.index >= sc.total - 1;
      const key = sc.itemId + ':' + sc.total;
      if ($('lnChips').dataset.k !== key) {
        $('lnChips').dataset.k = key;
        $('lnChips').innerHTML = sc.slides.map((x) => `<button data-i="${x.index}" data-type="${x.type || ''}" title="${(x.preview || '').replace(/"/g, '&quot;')}">${x.kind === 'bible' ? ((x.name || '').match(/:(\d+(?:-\d+)?)/)?.[1] || x.index + 1) : x.code || x.name?.[0] || '·'}${x.parts > 1 ? '<small>' + x.part + '</small>' : ''}</button>`).join('');
      }
      $('lnChips').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.i === sc.index));
      $('lnChips').querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
    const bid = s.timing?.blockId ?? null;
    if (bid !== lastBlock) { lastBlock = bid; renderItems(); }
    tick();
  });

  // ---------- Blocos ----------
  $('addBlockBtn').onclick = async () => { if (!getService()) return toast('Abra um culto primeiro'); await renderBlockTpls(); $('blockDlg').showModal(); };
  // Blocos prontos (ex.: Quarta-feira, Congresso de jovens): bloco + itens entram juntos no culto
  const KIND_TXT = { song: 'letras', media: 'mídias', bible: 'Bíblia', text: 'avisos', deck: 'slides', seq: 'sequências' };
  async function renderBlockTpls() {
    const list = await api('/api/blocktpls').catch(() => []);
    $('blkTpls').innerHTML = list.length
      ? list.map((t) => `<div class="blk-tpl" data-i="${t.i}" data-c="${esc(t.color || 'outro')}"><button class="bt-go" title="Colocar no fim do culto"><b>${esc(t.name)}</b><span>${t.count} ${t.count === 1 ? 'item' : 'itens'} · ${t.kinds.map((k) => KIND_TXT[k] || k).join(', ')}${t.minutes ? ' · ' + t.minutes + ' min' : ''}</span></button><button class="bt-del" title="Apagar este bloco pronto">×</button></div>`).join('')
      : '<div class="empty small">Nenhum bloco pronto ainda.</div>';
  }
  $('blkTpls').onclick = async (e) => {
    const row = e.target.closest('.blk-tpl');
    if (!row) return;
    const i = +row.dataset.i;
    if (e.target.closest('.bt-del')) {
      if (!confirm('Apagar o bloco pronto “' + row.querySelector('b').textContent + '”? (Os cultos que já usam continuam iguais.)')) return;
      await api('/api/blocktpls/' + i, { method: 'DELETE' });
      return renderBlockTpls();
    }
    const svc = getService();
    const r = await api(`/api/services/${svc.id}/blocktpl`, { method: 'POST', body: { i } });
    $('blockDlg').close();
    await openService(svc.id);
    toast(`Bloco “${row.querySelector('b').textContent}” colocado no fim do culto com ${r.count} itens · Ctrl+Z desfaz`);
  };
  $('blkCancel').onclick = () => $('blockDlg').close();
  $('blkGrid').onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    let title = b.dataset.b;
    if (!title) { title = await askText('Nome do bloco:', ''); if (!title) return; }
    const svc = getService();
    await api(`/api/services/${svc.id}/items`, { method: 'POST', body: { kind: 'block', title, text: JSON.stringify({ minutes: +b.dataset.m, color: b.dataset.c }) } });
    $('blockDlg').close();
    await openService(svc.id);
    toast(`Bloco "${title}" criado no fim do culto. Arraste para o lugar certo.`);
  };

  // ---------- Biblioteca recolhível ----------
  const applyLib = () => {
    document.body.classList.toggle('lib-min', pref.get('libMin'));
    $('libToggle').title = pref.get('libMin') ? 'Mostrar a biblioteca' : 'Recolher a biblioteca';
  };
  $('libToggle').onclick = () => { pref.set('libMin', !pref.get('libMin')); applyLib(); };
  applyLib();

  // ---------- Novo culto (em branco ou a partir de modelo) ----------
  $('newServiceBtn').onclick = async () => {
    const tpls = await api('/api/templates');
    $('nsTpl').innerHTML = '<option value="">Culto em branco</option>' + tpls.map((t) => `<option value="${t.i}">Modelo: ${esc(t.name)} (${t.count} itens)</option>`).join('');
    if (tpls.length) $('nsTpl').value = String(tpls[tpls.length - 1].i);
    $('nsDate').value = nextSunday();
    $('newSvcDlg').showModal();
  };
  $('nsCancel').onclick = () => $('newSvcDlg').close();
  $('nsGo').onclick = async () => {
    const body = { title: $('nsTitle').value.trim() || 'Culto', date: $('nsDate').value || new Date().toLocaleDateString('sv-SE') };
    if ($('nsTpl').value !== '') body.template = +$('nsTpl').value;
    const { id } = await api('/api/services', { method: 'POST', body });
    $('newSvcDlg').close();
    await loadServices(id);
    toast('Culto criado');
  };
  $('nsSaveTpl').onclick = async () => {
    const svc = getService();
    if (!svc) return;
    const name = await askText('Nome do modelo:', svc.title + ' padrão');
    if (!name) return;
    await api('/api/templates', { method: 'POST', body: { service_id: svc.id, name } });
    $('newSvcDlg').close();
    toast(`Modelo "${name}" salvo`);
  };
  function nextSunday() {
    const d = new Date();
    if (d.getDay() !== 0) d.setDate(d.getDate() + (7 - d.getDay()));
    return d.toLocaleDateString('sv-SE');
  }

  // ---------- Configurações: igreja, tela de espera e backup ----------
  async function loadChurch() {
    const [c, media, decks, bk] = await Promise.all([api('/api/settings/church'), api('/api/media'), api('/api/decks'), api('/api/settings/backup')]);
    $('chName').value = c.name || '';
    $('chStart').value = c.start || '19:00';
    $('chText').value = c.waitText || '';
    $('chLogo').innerHTML = '<option value="">Sem logo (mostra o nome)</option><option value="/brand/adpc.png">Logo da ADPC (se monta no telão)</option>' + media.filter((m) => m.type === 'image').map((m) => `<option value="${esc(m.url)}">${esc(m.name)}</option>`).join('');
    $('chLogo').value = c.logo || '';
    $('chMark').checked = c.mark !== false;
    showLogo();
    $('chDeck').innerHTML = '<option value="">Sem avisos</option>' + decks.map((d) => `<option value="${d.id}">${esc(d.title)} (${d.count})</option>`).join('');
    $('chDeck').value = c.deckId || '';
    $('chStartScr').value = c.startScreen || 'logo';
    $('chSafe').value = c.safe || 8; $('chSafeO').textContent = $('chSafe').value + '%';
    $('chAutoKw').checked = c.autoKw !== false;
    $('bkDir').value = bk.dir || '';
    $('bkOn').checked = !!bk.on;
    $('bkInfo').textContent = bk.last ? 'Último backup: ' + bk.last.split('-').reverse().join('/') : 'Nenhum backup ainda';
  }
  const showLogo = () => { $('chLogoImg').hidden = !$('chLogo').value; $('chLogoImg').src = $('chLogo').value || ''; };
  $('chLogo').onchange = showLogo;
  $('settingsBtn').addEventListener('click', () => loadChurch().catch(() => {}));
  $('stSave').addEventListener('click', async () => {
    try {
      await api('/api/settings/church', { method: 'PUT', body: { name: $('chName').value.trim(), logo: $('chLogo').value, mark: $('chMark').checked, start: $('chStart').value, waitText: $('chText').value.trim(), deckId: $('chDeck').value, startScreen: $('chStartScr').value, autoKw: $('chAutoKw').checked, safe: +$('chSafe').value } });
      await api('/api/settings/backup', { method: 'PUT', body: { dir: $('bkDir').value.trim(), on: $('bkOn').checked } });
    } catch (e) {
      toast(e.message);
    }
  });
  // Margem do telão: muda na hora (já dá para ver no telão com a grade ligada)
  let safeT;
  $('chSafe').oninput = () => {
    $('chSafeO').textContent = $('chSafe').value + '%';
    clearTimeout(safeT);
    safeT = setTimeout(() => api('/api/settings/church', { method: 'PUT', body: { safe: +$('chSafe').value } }).catch(() => {}), 150);
  };
  let gridOn = false;
  $('chGrid').onclick = () => { gridOn = !gridOn; cmd({ type: 'test-grid', value: gridOn }); $('chGrid').textContent = gridOn ? 'Esconder grade' : 'Mostrar grade no telão'; $('chGrid').classList.toggle('primary', gridOn); };
  $('settings')?.addEventListener('close', () => { if (gridOn) $('chGrid').click(); });
  // Levar tudo para outro computador
  $('trExport').onclick = async () => {
    $('trInfo').textContent = 'Preparando o arquivo… (com muitos vídeos pode levar alguns minutos)';
    $('trExport').disabled = true;
    try {
      const r = await saveFile('tudo', '/api/transfer/export');
      $('trInfo').textContent = r ? `Salvo em ${r.file} (${(r.size / 1048576).toFixed(1)} MB). Leve esse arquivo para o outro computador.` : 'Baixando… (veja a pasta Downloads)';
    } catch (e) { $('trInfo').textContent = e.message; } finally { $('trExport').disabled = false; }
  };
  $('songExport')?.addEventListener('click', async (e) => {
    e.preventDefault();
    try { const r = await saveFile('louvores', '/api/export'); toast(r ? 'Louvores salvos em ' + r.file : 'Baixando o backup dos louvores…'); } catch (err) { toast(err.message); }
  });
  $('trRestore').onclick = () => $('trFile').click();
  $('trFile').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (!confirm(`Restaurar "${f.name}"?\n\nOs louvores, cultos, temas e configurações DESTE computador serão trocados pelos do arquivo. (Uma cópia do que está aqui fica guardada na pasta de dados.) O aplicativo reabre sozinho.`)) return;
    const fd = new FormData();
    fd.append('file', f);
    $('trInfo').textContent = `Enviando ${(f.size / 1048576).toFixed(0)} MB…`;
    try {
      await api('/api/transfer/restore', { method: 'POST', body: fd });
      $('trInfo').textContent = 'Restaurando… o aplicativo vai reabrir em instantes.';
      setTimeout(() => location.reload(), 6000);
    } catch (err) { $('trInfo').textContent = err.message; }
  };
  $('bkNow').onclick = async () => {
    try {
      await api('/api/settings/backup', { method: 'PUT', body: { dir: $('bkDir').value.trim(), on: $('bkOn').checked } });
      $('bkInfo').textContent = 'Fazendo backup…';
      const r = await api('/api/backup/run', { method: 'POST' });
      $('bkInfo').textContent = `Salvo: ${r.file} (${(r.size / 1048576).toFixed(1)} MB)`;
    } catch (e) {
      $('bkInfo').textContent = e.message;
    }
  };
}
