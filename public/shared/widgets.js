// Cronômetro e Sorteio no telão. O desenho usa as cores e fontes do tema (variáveis do palco).
// Os tempos vêm no relógio do servidor; cada tela corrige a diferença (skew) ao receber o estado.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// abertura do sorteio: logo da igreja (com vinheta) e depois 3, 2, 1 — um número a cada COUNT_STEP
export const INTRO_LOGO = 2600, COUNT_STEP = 900, INTRO = INTRO_LOGO + 3 * COUNT_STEP;
// Batidas da roleta: começa rápida e vai freando até parar no ganhador (a última batida = revelação).
// A tela troca o nome e o som dá um "tic" exatamente nas mesmas batidas.
const tickCache = new Map();
export function drawTicks(dur) {
  if (tickCache.has(dur)) return tickCache.get(dur);
  const out = [];
  let t = 0;
  while (t < dur - 120) {
    out.push(t);
    const x = t / dur;
    t += 85 + 520 * Math.pow(x, 2.4);
  }
  // espaça a sobra para a última batida cair certinho no fim
  const k = dur / (t || 1);
  const ticks = out.map((v) => Math.round(v * k));
  ticks.push(dur);
  tickCache.set(dur, ticks);
  return ticks;
}
export function fmtTime(ms) {
  const t = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// Quanto falta (regressivo) ou quanto passou (progressivo), em ms
export function timerValue(w, now) {
  if (w.mode === 'up') return w.running ? w.elapsed + (now - w.since) : w.elapsed;
  return w.running ? Math.max(0, w.remaining - (now - w.since)) : w.remaining;
}

export function widgetHTML(w) {
  if (!w) return '';
  if (w.type === 'timer') {
    return `<div class="wg wg-timer" data-wg='${esc(JSON.stringify(w))}'>
      ${w.title ? `<div class="wg-title">${esc(w.title)}</div>` : ''}
      <div class="wg-clock">${fmtTime(timerValue(w, w.at))}</div>
      <div class="wg-end">${esc(w.endText || '')}</div>
    </div>`;
  }
  if (w.type === 'draw') {
    const done = w.phase === 'done';
    const intro = w.phase === 'spin' && w.intro;
    return `<div class="wg wg-draw ${w.phase} ${intro ? 'has-intro p-logo' : ''}" data-wg='${esc(JSON.stringify({ ...w, names: undefined }))}' data-names='${esc(JSON.stringify(w.names || []))}'>
      ${intro ? `<div class="wg-intro"><div class="wg-brand"><i class="wg-ring"></i><i class="wg-ring r2"></i>${w.logo ? `<img class="wg-logo" src="${esc(w.logo)}" alt="">` : ''}<div class="wg-intro-t">${esc(w.title || 'Sorteio')}${w.prize ? `<span>${esc(w.prize)}</span>` : ''}</div></div><div class="wg-count"></div></div>` : ''}
      <div class="wg-rays"></div>
      <div class="wg-main">
      <div class="wg-title">${esc(w.title || 'Sorteio')}</div>
      ${w.prize ? `<div class="wg-prize">${esc(w.prize)}</div>` : ''}
      <div class="wg-reel"><div class="wg-name">${w.phase === 'ready' ? `${w.count} participantes` : done ? esc(w.winner) : '…'}</div></div>
      <div class="wg-sub">${w.phase === 'ready' ? 'Boa sorte!' : done ? 'Parabéns!' : ''}</div>
      </div>
      ${w.past?.length ? `<div class="wg-past">Já sorteados: ${w.past.map(esc).join(' · ')}</div>` : ''}
      <div class="wg-confetti"></div>
    </div>`;
  }
  return '';
}

// Chamar sempre (requestAnimationFrame): atualiza relógio e a roleta do sorteio
export function tickWidgets(root, now) {
  root.querySelectorAll('.content-layer:not(.leave) .wg-timer').forEach((el) => {
    let w; try { w = JSON.parse(el.dataset.wg); } catch { return; }
    const v = timerValue(w, now);
    const txt = fmtTime(w.mode === 'down' ? v + 999 : v); // regressivo arredonda para cima (mostra 00:01 até o fim)
    const clock = el.querySelector('.wg-clock');
    if (clock.textContent !== txt) { clock.textContent = txt; clock.style.fontSize = txt.length > 5 ? '240px' : ''; }
    const over = w.mode === 'down' && v <= 0;
    el.classList.toggle('over', over);
    el.classList.toggle('last', w.mode === 'down' && v > 0 && v <= 10000 && w.running);
    el.classList.toggle('paused', !w.running && !over);
  });
  root.querySelectorAll('.content-layer:not(.leave) .wg-draw.spin').forEach((el) => {
    let w, names; try { w = JSON.parse(el.dataset.wg); names = JSON.parse(el.dataset.names); } catch { return; }
    let t0 = now - w.startedAt;
    // abertura: logo da igreja (1,7 s) e contagem 3, 2, 1 — depois a roleta
    if (w.intro) {
      const phase = t0 < INTRO_LOGO ? 'p-logo' : t0 < INTRO ? 'p-count' : 'p-reel';
      if (!el.classList.contains(phase)) { el.classList.remove('p-logo', 'p-count', 'p-reel'); el.classList.add(phase); }
      if (phase === 'p-count') {
        const n = String(3 - Math.floor((t0 - INTRO_LOGO) / COUNT_STEP));
        const c = el.querySelector('.wg-count');
        if (c && c.textContent !== n) { c.textContent = n; c.classList.remove('go'); void c.offsetWidth; c.classList.add('go'); }
      }
      if (phase !== 'p-reel') return;
      t0 -= INTRO;
    }
    const t = Math.min(1, t0 / w.dur);
    const nameEl = el.querySelector('.wg-name');
    if (t >= 1 || !names.length) {
      if (!el.classList.contains('landed')) {
        el.classList.add('landed');
        nameEl.textContent = w.winner;
        sizeName(nameEl);
        el.querySelector('.wg-sub').textContent = 'Parabéns!';
        confetti(el.querySelector('.wg-confetti'));
      }
      return;
    }
    // gira rápido e vai freando (todas as telas mostram o mesmo nome no mesmo instante)
    // quantas batidas já passaram (mesma conta do som)
    const ticks = drawTicks(w.dur);
    let steps = 0;
    while (steps < ticks.length && ticks[steps] <= t0) steps++;
    const n = names[(w.seed + steps) % names.length];
    if (nameEl.textContent !== n) { nameEl.textContent = n; sizeName(nameEl); nameEl.classList.remove('tick'); void nameEl.offsetWidth; nameEl.classList.add('tick'); }
  });
}

// nome comprido fica menor (cabe sem quebrar no meio da palavra)
function sizeName(el) {
  const n = el.textContent.length;
  el.classList.toggle('long', n > 11 && n <= 20);
  el.classList.toggle('xlong', n > 20);
}
function confetti(box) {
  if (!box || box.childElementCount) return;
  const colors = ['#ffd24a', '#ff6b6b', '#5cc8ff', '#7dff9a', '#ffffff', '#c08cff'];
  let html = '';
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * 100, d = 2.2 + Math.random() * 2.2, delay = Math.random() * .6, r = Math.random() * 720 - 360, s = 10 + Math.random() * 14;
    html += `<i style="left:${x}%;width:${s}px;height:${s * .45}px;background:${colors[i % colors.length]};animation-duration:${d}s;animation-delay:${delay}s;--r:${r}deg"></i>`;
  }
  box.innerHTML = html;
}

// Lista de nomes colada do WhatsApp/Telegram/planilha → nomes limpos
export function parseNames(text, { unique = true } = {}) {
  const out = [];
  const seen = new Set();
  for (let raw of String(text || '').replace(/\r/g, '').split(/\n|;|\t/)) {
    let t = raw.trim();
    if (!t) continue;
    // "[29/11 10:02] Fulano: mensagem" ou "29/11/2026 10:02 - Fulano: mensagem" → Fulano
    const chat = t.match(/^\[?\d{1,2}\/\d{1,2}(?:\/\d{2,4})?,?\s+\d{1,2}:\d{2}(?::\d{2})?\]?\s*-?\s*([^:]{2,60}):/);
    if (chat) t = chat[1];
    t = t.replace(/^\s*(?:\d{1,4}\s*[-.)º°]\s*|[-•*–]\s*)/, '').replace(/\s+/g, ' ').trim();
    // vírgula só separa quando a linha tem vários nomes curtos
    const parts = t.includes(',') && t.split(',').every((p) => p.trim().split(' ').length <= 4) ? t.split(',') : [t];
    for (let p of parts) {
      p = p.trim();
      if (p.length < 2 || p.length > 80 || /^https?:/i.test(p)) continue;
      const k = p.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[̀-ͯ]/g, '');
      if (unique && seen.has(k)) continue;
      seen.add(k);
      out.push(p);
    }
  }
  return out;
}
