// Organização do culto: barra de comando, blocos com tempo, cronômetro, biblioteca recolhível,
import { askText } from '/operator/ask.js';
// novo culto a partir de modelo, igreja/tela de espera e backup.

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
  $('lnChips').onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) cmd({ type: 'screen-goto', index: +b.dataset.i }); };
  $('tmGo').onclick = () => {
    if (!getLive()?.timing?.serviceStart) { cmd({ type: 'timer', action: 'start' }); return toast('Culto iniciado · o tempo está contando'); }
    if (confirm('Encerrar o culto? O tempo volta a zero.')) cmd({ type: 'timer', action: 'reset' });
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
    // Congelado com letra no telão: controle próprio do telão embaixo do monitor "No telão"
    const sc = s.frozen && s.screen?.navigable ? s.screen : null;
    $('liveNav').hidden = !sc;
    document.body.classList.toggle('screen-nav', !!sc);
    if (sc) {
      const cur = sc.slides[sc.index] || {};
      $('lnName').textContent = (cur.name || '') + (cur.parts > 1 && cur.kind !== 'bible' ? ` ${cur.part}/${cur.parts}` : '');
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
      await api('/api/settings/church', { method: 'PUT', body: { name: $('chName').value.trim(), logo: $('chLogo').value, mark: $('chMark').checked, start: $('chStart').value, waitText: $('chText').value.trim(), deckId: $('chDeck').value, startScreen: $('chStartScr').value, autoKw: $('chAutoKw').checked } });
      await api('/api/settings/backup', { method: 'PUT', body: { dir: $('bkDir').value.trim(), on: $('bkOn').checked } });
    } catch (e) {
      toast(e.message);
    }
  });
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
