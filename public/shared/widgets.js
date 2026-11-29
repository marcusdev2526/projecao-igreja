// Cronômetro e Sorteio no telão. O desenho usa as cores e fontes do tema (variáveis do palco).
// Os tempos vêm no relógio do servidor; cada tela corrige a diferença (skew) ao receber o estado.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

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
    return `<div class="wg wg-draw ${w.phase}" data-wg='${esc(JSON.stringify({ ...w, names: undefined }))}' data-names='${esc(JSON.stringify(w.names || []))}'>
      <div class="wg-title">${esc(w.title || 'Sorteio')}</div>
      ${w.prize ? `<div class="wg-prize">${esc(w.prize)}</div>` : ''}
      <div class="wg-reel"><div class="wg-name">${w.phase === 'ready' ? `${w.count} participantes` : done ? esc(w.winner) : '…'}</div></div>
      <div class="wg-sub">${w.phase === 'ready' ? 'Boa sorte!' : done ? 'Parabéns!' : ''}</div>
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
    const t = Math.min(1, (now - w.startedAt) / w.dur);
    const nameEl = el.querySelector('.wg-name');
    if (t >= 1 || !names.length) {
      if (!el.classList.contains('landed')) {
        el.classList.add('landed');
        nameEl.textContent = w.winner;
        el.querySelector('.wg-sub').textContent = 'Parabéns!';
        confetti(el.querySelector('.wg-confetti'));
      }
      return;
    }
    // gira rápido e vai freando (todas as telas mostram o mesmo nome no mesmo instante)
    const steps = Math.floor(w.spins * (1 - Math.pow(1 - t, 3)));
    const n = names[(w.seed + steps) % names.length];
    if (nameEl.textContent !== n) { nameEl.textContent = n; nameEl.classList.remove('tick'); void nameEl.offsetWidth; nameEl.classList.add('tick'); }
  });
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
