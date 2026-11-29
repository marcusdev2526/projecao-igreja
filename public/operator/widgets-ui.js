// Avisos › Cronômetro e Sorteio: janelas do operador que mandam o estado para o telão
import { fmtTime, timerValue, parseNames, INTRO } from '/shared/widgets.js';

export function initWidgets({ cmd, toast, esc, socket, api, getService, openService }) {
  const $ = (id) => document.getElementById(id);
  let live = null, skew = 0;
  const wNow = () => Date.now() + skew;
  const liveW = (type) => (live?.kind === 'widget' && live.slide?.widget?.type === type ? live.slide.widget : null);
  socket.on('state', (s) => { live = s; if (s.now) skew = s.now - Date.now(); paintTimer(); });

  // ---------------- Cronômetro ----------------
  let mode = 'down';
  const total = () => (Math.max(0, +$('tmMin').value || 0) * 60 + Math.max(0, Math.min(59, +$('tmSec').value || 0))) * 1000;
  $('tmMode').onclick = (e) => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    mode = b.dataset.m;
    $('tmMode').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    $('tmTimeRow').hidden = $('tmEndRow').hidden = mode === 'up';
    if (mode === 'up' && $('tmTitle').value === 'O culto começa em') $('tmTitle').value = 'Tempo';
    if (mode === 'down' && $('tmTitle').value === 'Tempo') $('tmTitle').value = 'O culto começa em';
  };
  $('tmPresets').onclick = (e) => {
    const b = e.target.closest('[data-s]');
    if (!b) return;
    $('tmMin').value = Math.floor(b.dataset.s / 60);
    $('tmSec').value = b.dataset.s % 60;
  };
  const sendTimer = (w, update) => cmd({ type: 'widget', update, widget: { type: 'timer', title: $('tmTitle').value.trim(), endText: $('tmEnd').value.trim(), mode, ...w } });
  $('tmShow').onclick = () => {
    if (mode === 'down' && !total()) return toast('Escolha quanto tempo');
    sendTimer({ running: true, remaining: total(), elapsed: 0 }, false);
  };
  $('tmPause').onclick = () => {
    const w = liveW('timer');
    if (!w) return;
    const v = timerValue(w, wNow());
    sendTimer(w.mode === 'up' ? { mode: 'up', running: !w.running, elapsed: v } : { mode: 'down', running: !w.running, remaining: v }, true);
  };
  const shift = (ms) => {
    const w = liveW('timer');
    if (!w) return;
    const v = timerValue(w, wNow());
    sendTimer(w.mode === 'up' ? { mode: 'up', running: w.running, elapsed: Math.max(0, v + ms) } : { mode: 'down', running: w.running || v + ms > 0, remaining: Math.max(0, v + ms) }, true);
  };
  $('tmPlus').onclick = () => shift(60000);
  $('tmMinus').onclick = () => shift(-60000);
  $('tmReset').onclick = () => { const w = liveW('timer'); if (w) sendTimer(w.mode === 'up' ? { mode: 'up', running: false, elapsed: 0 } : { mode: 'down', running: false, remaining: total() }, true); };
  function paintTimer() {
    const w = liveW('timer');
    ['tmPause', 'tmPlus', 'tmMinus', 'tmReset'].forEach((id) => ($(id).disabled = !w));
    $('tmPause').textContent = w && !w.running ? 'Continuar' : 'Pausar';
    $('tmShow').textContent = w ? 'Recomeçar do início' : 'Mostrar e iniciar';
    if (!w) { $('tmLiveClock').textContent = '--:--'; $('tmLiveInfo').textContent = 'Ainda não está no telão'; }
  }
  (function tick() {
    const w = liveW('timer');
    if (w && $('timerDlg').open) {
      const v = timerValue(w, wNow());
      $('tmLiveClock').textContent = fmtTime(w.mode === 'down' ? v + 999 : v);
      $('tmLiveInfo').textContent = w.mode === 'down' && v <= 0 ? 'Acabou — aparece a frase no telão' : w.running ? 'No telão, contando' : 'Pausado';
    }
    setTimeout(tick, 250);
  })();
  $('avTimerBtn').onclick = () => { paintTimer(); $('timerDlg').showModal(); };
  $('tmClose').onclick = () => $('timerDlg').close();

  // ---------------- Sorteio ----------------
  const KEY = 'sorteio';
  let st = { names: '', title: 'Sorteio', prize: '', winners: [] };
  try { st = { ...st, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
  $('drNames').value = st.names;
  $('drTitle').value = st.title;
  $('drPrize').value = st.prize;
  const pool = () => {
    const all = parseNames($('drNames').value, { unique: $('drUnique').checked });
    if (!$('drRemove').checked) return all;
    const won = new Set(st.winners.map((w) => w.name.toLowerCase()));
    return all.filter((n) => !won.has(n.toLowerCase()));
  };
  function paintDraw() {
    const all = parseNames($('drNames').value, { unique: $('drUnique').checked });
    const p = pool();
    const none = all.length && !p.length;
    $('drGo').disabled = !!none;
    $('drGo').textContent = none ? 'Todos já foram sorteados' : st.winners.length ? 'Sortear de novo' : 'Sortear agora!';
    $('drCount').textContent = `${all.length} ${all.length === 1 ? 'nome' : 'nomes'}${p.length !== all.length ? ` · ${p.length} ainda concorrendo` : ''}`;
    $('drHist').innerHTML = st.winners.length
      ? `<div class="sub-h">Ganhadores <a href="#" class="link" id="drClear">limpar</a></div>` + st.winners.map((w, i) => `<div><b>${i + 1}º</b> ${esc(w.name)}${w.prize ? ` <span class="muted">· ${esc(w.prize)}</span>` : ''}</div>`).join('')
      : '';
    $('drClear')?.addEventListener('click', (e) => { e.preventDefault(); st.winners = []; save(); paintDraw(); $('drWinName').textContent = '—'; });
  }
  ['drNames', 'drTitle', 'drPrize'].forEach((id) => $(id).addEventListener('input', () => { st.names = $('drNames').value; st.title = $('drTitle').value; st.prize = $('drPrize').value; save(); paintDraw(); }));
  ['drUnique', 'drRemove'].forEach((id) => $(id).addEventListener('change', paintDraw));
  // amostra de nomes para a roleta (o telão não precisa da lista inteira)
  const sample = (list, n = 60) => {
    if (list.length <= n) return list.slice();
    const out = new Set();
    while (out.size < n) out.add(list[rnd(list.length)]);
    return [...out];
  };
  // nomes para a roleta: sem o ganhador, misturados; se forem poucos, repete para girar bonito
  const rollNames = (all, winner) => {
    let base = all.filter((n) => n !== winner);
    if (!base.length) base = ['…'];
    const out = [];
    while (out.length < Math.min(60, Math.max(12, base.length))) out.push(base[rnd(base.length)]);
    for (let i = 1; i < out.length; i++) if (out[i] === out[i - 1] && base.length > 1) out[i] = base[(base.indexOf(out[i]) + 1) % base.length];
    out.push(winner);
    return out;
  };
  const rnd = (n) => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
  const base = () => ({ type: 'draw', title: $('drTitle').value.trim() || 'Sorteio', prize: $('drPrize').value.trim(), past: st.winners.map((w) => w.name) });
  $('drShow').onclick = () => {
    const p = pool();
    if (!p.length) return toast('Cole os nomes dos participantes');
    cmd({ type: 'widget', widget: { ...base(), phase: 'ready', count: p.length } });
  };
  let busy = false;
  $('drGo').onclick = () => {
    if (busy) return;
    const p = pool();
    if (p.length < 1) return toast(st.winners.length ? 'Todos já ganharam. Desmarque “Quem ganhar sai da lista” ou limpe os ganhadores.' : 'Cole os nomes dos participantes');
    const winner = p[rnd(p.length)]; // sorteio justo (gerador criptográfico do navegador)
    // a roleta mostra todos os nomes (até quem já ganhou), para girar de verdade mesmo quando sobram poucos
    const all = parseNames($('drNames').value, { unique: $('drUnique').checked });
    const names = rollNames(all, winner);
    const dur = +$('drDur').value || 7000;
    const intro = $('drIntro').checked;
    cmd({ type: 'widget', widget: { ...base(), phase: 'spin', intro, sound: $('drSound').checked, count: p.length, names, winner, dur, spins: Math.round(dur / 55), seed: rnd(1000) } });
    busy = true;
    $('drGo').disabled = true;
    $('drWinName').textContent = 'Sorteando…';
    setTimeout(() => {
      busy = false;
      $('drGo').disabled = false;
      $('drWinName').textContent = winner;
      st.winners.push({ name: winner, prize: $('drPrize').value.trim() });
      save();
      paintDraw();
    }, dur + (intro ? INTRO : 0) + 300);
  };
  // Sorteio no culto: fica pronto na lista; no Início, ▶ Sortear faz a abertura, a roleta e mostra o ganhador
  let editId = null;
  const itemData = () => ({ title: $('drTitle').value.trim() || 'Sorteio', prize: $('drPrize').value.trim(), names: parseNames($('drNames').value, { unique: $('drUnique').checked }),
    dur: +$('drDur').value || 7000, remove: $('drRemove').checked, intro: $('drIntro').checked, sound: $('drSound').checked });
  $('drSvc').onclick = async () => {
    const svc = getService();
    if (!svc) return toast('Abra um culto primeiro');
    const d = itemData();
    if (!d.names.length) return toast('Cole os nomes dos participantes');
    const title = d.prize ? `Sorteio · ${d.prize}` : d.title;
    if (editId) {
      const old = svc.items.find((i) => i.id === editId);
      let winners = [];
      try { winners = JSON.parse(old?.text || '{}').winners || []; } catch {}
      await api('/api/items/' + editId, { method: 'PUT', body: { title, text: JSON.stringify({ ...d, winners }) } });
    } else await api(`/api/services/${svc.id}/items`, { method: 'POST', body: { kind: 'draw', title, text: JSON.stringify({ ...d, winners: [] }) } });
    await openService(svc.id);
    toast(editId ? 'Sorteio atualizado no culto' : `Sorteio pronto no culto “${svc.title}”. Na hora, clique nele e em ▶ Sortear`);
    editId = null;
    $('drawDlg').close();
  };
  document.addEventListener('draw-edit', (e) => {
    const it = e.detail;
    let j = {};
    try { j = JSON.parse(it.text || '{}'); } catch {}
    editId = it.id;
    $('drNames').value = (j.names || []).join('\n');
    $('drTitle').value = j.title || 'Sorteio';
    $('drPrize').value = j.prize || '';
    $('drDur').value = String(j.dur || 7000);
    $('drRemove').checked = j.remove !== false;
    $('drIntro').checked = j.intro !== false;
    $('drSound').checked = j.sound !== false;
    $('drSvc').textContent = 'Salvar no culto';
    paintDraw();
    $('drawDlg').showModal();
  });
  $('drawDlg').addEventListener('close', () => { editId = null; $('drSvc').textContent = 'Pôr no culto'; });
  $('avDrawBtn').onclick = () => { paintDraw(); $('drawDlg').showModal(); setTimeout(() => (!$('drNames').value ? $('drNames') : $('drGo')).focus(), 50); };
  $('drClose').onclick = () => $('drawDlg').close();
}
