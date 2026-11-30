// Aplicativo do Windows (Electron): abre o sistema como um programa, sem navegador e sem janela preta.
//  • liga o servidor escondido (o mesmo de sempre) usando o Node que vem dentro do aplicativo
//  • abre o painel numa janela própria e o telão em tela cheia no projetor (2º monitor), sozinho
//  • funciona sem internet; os dados ficam em %LOCALAPPDATA%\ProjecaoIgreja\dados (atualizar/reinstalar não apaga)
//  • depois de uma atualização pelo botão "Atualizar", religa o servidor e recarrega as janelas
import { app, BrowserWindow, screen, shell, Menu, dialog, ipcMain, globalShortcut } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const BASE = `http://localhost:${PORT}`;
const RESTART_CODE = 42;
const HOME = process.platform === 'win32' && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'ProjecaoIgreja') : path.join(app.getPath('userData'));
const DATA = path.join(HOME, 'dados');
const ICON = path.join(ROOT, 'electron', 'icon.png');

// ---------------------------------------------------------------- código atualizado pelo botão "Atualizar"
// A pasta do programa pode ser só-leitura (instalado "para todos os usuários" em C:\\Program Files).
// Por isso as atualizações ficam em %LOCALAPPDATA%\\ProjecaoIgreja\\codigo e o servidor roda de lá.
// Se instalarem um Setup.exe mais novo, a cópia antiga é descartada e volta a valer a do programa.
const CODE_DIR = path.join(HOME, 'codigo');
const CODE_NEW = path.join(HOME, 'codigo-novo');
const bundledVersion = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; } catch { return '?'; } })();
function rmDir(d) {
  try { fs.unlinkSync(path.join(d, 'node_modules')); } catch {} // é um atalho (junção): apaga só o atalho
  try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
}
function codeRoot() {
  try {
    // 1) uma atualização baixada e completa entra no lugar da anterior
    if (fs.existsSync(path.join(CODE_NEW, '.pronto'))) {
      rmDir(CODE_DIR);
      fs.renameSync(CODE_NEW, CODE_DIR);
      fs.writeFileSync(path.join(CODE_DIR, '.base'), bundledVersion);
    } else if (fs.existsSync(CODE_NEW)) rmDir(CODE_NEW); // download interrompido
    if (!fs.existsSync(path.join(CODE_DIR, 'server', 'index.js'))) return ROOT;
    // 2) instalaram um Setup.exe diferente depois: vale o do programa
    let base = '';
    try { base = fs.readFileSync(path.join(CODE_DIR, '.base'), 'utf8').trim(); } catch {}
    if (base !== bundledVersion) { rmDir(CODE_DIR); return ROOT; }
    // 3) as bibliotecas continuam as do programa
    const nm = path.join(CODE_DIR, 'node_modules');
    if (!fs.existsSync(path.join(nm, 'express'))) {
      try { fs.unlinkSync(nm); } catch {}
      fs.symlinkSync(path.join(ROOT, 'node_modules'), nm, 'junction');
    }
    return CODE_DIR;
  } catch {
    return ROOT;
  }
}

app.setAppUserModelId('br.org.adpcmacae.projecao');
// vídeo e playback tocam com som assim que vão para o telão
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// vídeo: decodificação pela placa de vídeo (inclusive HEVC/H.265 do iPhone) e o telão nunca "dorme" em segundo plano
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport,D3D11VideoDecoder');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (panel) { if (panel.isMinimized()) panel.restore(); panel.focus(); } });

let server = null;
let panel = null;
let tel = null;
let quitting = false;
const crashTimes = [];

// ---------------------------------------------------------------- dados de uma instalação antiga (zip)
// Na primeira vez, se achar a pasta "data" de uma instalação antiga, traz os louvores, cultos e mídias.
function migrateOldData() {
  try {
    if (fs.existsSync(path.join(DATA, 'louvores.db'))) return;
    const home = process.env.USERPROFILE || process.env.HOME || '';
    const roots = ['Desktop', 'Área de Trabalho', 'Downloads', 'Documents', 'Documentos', 'OneDrive\\Desktop', 'OneDrive\\Área de Trabalho', 'OneDrive\\Documentos'].map((d) => path.join(home, d));
    roots.push('C:\\', 'D:\\');
    const found = [];
    for (const r of roots) {
      let names = [];
      try { names = fs.readdirSync(r); } catch { continue; }
      for (const n of names) {
        if (!/proje/i.test(n)) continue;
        for (const sub of ['', ...(() => { try { return fs.readdirSync(path.join(r, n)); } catch { return []; } })()]) {
          const db = path.join(r, n, sub, 'data', 'louvores.db');
          try { const st = fs.statSync(db); found.push({ dir: path.dirname(db), t: st.mtimeMs }); } catch {}
        }
      }
    }
    if (!found.length) return;
    found.sort((a, b) => b.t - a.t);
    fs.mkdirSync(DATA, { recursive: true });
    fs.cpSync(found[0].dir, DATA, { recursive: true, errorOnExist: false, force: false });
    fs.writeFileSync(path.join(DATA, 'migrado-de.txt'), found[0].dir);
  } catch {}
}

// ---------------------------------------------------------------- servidor
// religar depois de uma queda ou de uma atualização: o telão volta para onde estava
let restoreNext = process.argv.includes('--restaurar');
function startServer() {
  const restore = restoreNext;
  restoreNext = false;
  fs.mkdirSync(DATA, { recursive: true });
  const log = fs.openSync(path.join(DATA, 'sistema.log'), 'a');
  const CODE = app.isPackaged ? codeRoot() : ROOT;
  server = spawn(process.execPath, ['--no-warnings', path.join(CODE, 'server', 'index.js')], {
    cwd: CODE,
    windowsHide: true,
    stdio: ['ignore', log, log],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: String(PORT), DATA_DIR: DATA, PROJECAO_LAUNCHER: '1', PROJECAO_APP: '1', PROJECAO_CODE_OUT: app.isPackaged ? CODE_NEW : '', PROJECAO_RESTORE: restore ? '1' : '' },
  });
  server.on('exit', async (code) => {
    server = null;
    if (quitting) return;
    if (code === RESTART_CODE) {
      // atualização instalada: reabre o aplicativo inteiro (assim a parte das janelas também fica nova)
      quitting = true;
      app.relaunch({ args: [...process.argv.slice(1).filter((a) => a !== '--restaurar'), '--restaurar'] });
      app.exit(0);
      return;
    }
    if (code === 0) { quitting = true; return app.quit(); } // "Fechar o sistema"
    // outra cópia já está ligada nesta porta: segue usando ela
    if (await isUp()) return;
    const now = Date.now();
    crashTimes.push(now);
    while (crashTimes.length && now - crashTimes[0] > 60000) crashTimes.shift();
    if (crashTimes.length <= 5) { restoreNext = true; setTimeout(startServer, 1500); return; }
    dialog.showErrorBox('Projeção ADPC', 'O sistema parou várias vezes seguidas.\nVeja o arquivo sistema.log em:\n' + DATA);
    app.quit();
  });
}
function isUp() {
  return new Promise((res) => {
    const rq = http.get(BASE + '/sw.js', (r) => { r.resume(); res(r.statusCode === 200); });
    rq.on('error', () => res(false));
    rq.setTimeout(1500, () => { rq.destroy(); res(false); });
  });
}
async function waitReady(ms = 40000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await isUp()) return true; await new Promise((r) => setTimeout(r, 300)); }
  return false;
}

// ---------------------------------------------------------------- monitores
// Preferência do telão: 'auto' (o monitor que não é o do painel), o id de um monitor, ou 'janela'
const PREF = path.join(HOME, 'aplicativo.json');
const readPref = () => { try { return JSON.parse(fs.readFileSync(PREF, 'utf8')); } catch { return {}; } };
const writePref = (o) => { try { fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(PREF, JSON.stringify({ ...readPref(), ...o }, null, 2)); } catch {} };
const panelDisplay = () => (panel && !panel.isDestroyed() ? screen.getDisplayMatching(panel.getBounds()) : screen.getPrimaryDisplay());
// Onde o telão deve ficar em tela cheia. null = não há outro monitor (ou escolheu "janela"): o telão vira janela comum
// e NUNCA cobre o painel.
function telaoDisplay() {
  const all = screen.getAllDisplays();
  const pd = panelDisplay();
  const pref = readPref().telao || 'auto';
  if (pref === 'janela') return null;
  if (pref !== 'auto') { const d = all.find((x) => String(x.id) === String(pref)); if (d && d.id !== pd.id) return d; }
  return all.find((x) => x.id !== pd.id) || null;
}
function displaysInfo() {
  const pd = panelDisplay();
  const td = tel && !tel.isDestroyed() && tel.isVisible() ? screen.getDisplayMatching(tel.getBounds()) : null;
  const prim = screen.getPrimaryDisplay();
  return {
    pref: readPref().telao || 'auto',
    telaoOpen: !!(tel && !tel.isDestroyed()),
    telaoFull: !!(tel && !tel.isDestroyed() && tel.isFullScreen()),
    displays: screen.getAllDisplays().map((d, i) => ({ id: String(d.id), n: i + 1, label: d.label || '', w: d.size.width, h: d.size.height, primary: d.id === prim.id, panel: d.id === pd.id, telao: !!td && td.id === d.id })),
  };
}

// ---------------------------------------------------------------- janelas
const SAFE = { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false };
function lock(win) {
  const wc = win.webContents;
  wc.on('will-navigate', (e, url) => { if (!url.startsWith(BASE)) { e.preventDefault(); if (/^https?:\/\//.test(url)) shell.openExternal(url); } });
  wc.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(BASE + '/screen.html')) { openTelao(); return { action: 'deny' }; }
    if (url.startsWith(BASE)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: ICON, backgroundColor: '#000', webPreferences: SAFE } };
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.session.setPermissionRequestHandler((_wc, perm, cb) => cb(['fullscreen', 'clipboard-sanitized-write', 'clipboard-read', 'media'].includes(perm)));
  // F11 tela cheia · Ctrl+Shift+I ferramentas (para suporte) · Ctrl+R recarrega
  wc.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (i.control && i.shift && i.key.toLowerCase() === 'i') { wc.toggleDevTools(); e.preventDefault(); }
    else if (i.control && !i.shift && i.key.toLowerCase() === 'r') { wc.reload(); e.preventDefault(); }
    // Esc no telão que está em cima do painel (mesmo monitor): sai da tela cheia e mostra o painel
    else if (win === tel && i.key === 'Escape' && win.isFullScreen() && screen.getDisplayMatching(win.getBounds()).id === panelDisplay().id) { telaoWindowed(); e.preventDefault(); }
  });
}
function openPanel() {
  panel = new BrowserWindow({ width: 1440, height: 900, minWidth: 1100, minHeight: 620, show: false, title: 'Projeção ADPC', icon: ICON, autoHideMenuBar: true, backgroundColor: '#0b0f17', webPreferences: { ...SAFE, preload: path.join(ROOT, 'electron', 'preload.cjs') } });
  lock(panel);
  panel.once('ready-to-show', () => { panel.maximize(); panel.show(); });
  panel.on('page-title-updated', (e) => e.preventDefault());
  panel.on('closed', () => { panel = null; app.quit(); });
  // painel mudou de monitor: o telão vai para o outro
  panel.on('moved', () => { if (tel) placeTelao(); });
  panel.on('maximize', () => { if (tel) setTimeout(() => placeTelao(), 300); });
  panel.loadURL(BASE + '/');
}
// Telão: tela cheia no outro monitor (projetor/TV); com um monitor só, abre como janela comum ao lado do painel
function openTelao() {
  if (tel && !tel.isDestroyed()) { placeTelao(); tel.show(); if (!tel.isFullScreen()) tel.focus(); return; }
  // já nasce no monitor certo e em tela cheia (sem precisar mover depois)
  const d = telaoDisplay();
  const at = d ? { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height, fullscreen: true } : { width: 960, height: 540 };
  tel = new BrowserWindow({ ...at, show: false, title: 'Telão · Projeção ADPC', icon: ICON, autoHideMenuBar: true, backgroundColor: '#000', webPreferences: { ...SAFE, backgroundThrottling: false } });
  wireTelao();
  tel.once('ready-to-show', () => { const w = tel; if (!d) placeTelao(true); w?.show(); if (panel) panel.focus(); });
  tel.loadURL(BASE + '/screen.html');
}
// No Windows, sair da tela cheia demora um instante: mover a janela antes disso não funciona (ela ficava no mesmo
// monitor). Por isso: sai da tela cheia → espera → leva para o outro monitor → entra em tela cheia → confere.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function leaveFull() {
  if (!tel || !tel.isFullScreen()) return;
  await new Promise((r) => { const t = setTimeout(r, 900); tel.once('leave-full-screen', () => { clearTimeout(t); r(); }); tel.setFullScreen(false); });
  await wait(120);
}
let moving = Promise.resolve();
const serial = (fn) => (moving = moving.then(fn, fn).catch(() => {}));
function telaoWindowed() {
  return serial(async () => {
    if (!tel || tel.isDestroyed()) return;
    tel.setAlwaysOnTop(false);
    await leaveFull();
    const wa = panelDisplay().workArea;
    tel.setBounds({ x: wa.x + wa.width - 980, y: wa.y + wa.height - 580, width: 960, height: 540 });
    panel?.show();
    panel?.focus();
  });
}
const onDisplay = (d) => tel && !tel.isDestroyed() && screen.getDisplayMatching(tel.getBounds()).id === d.id;
function placeTelao(force = false) {
  if (!tel || tel.isDestroyed()) return;
  const d = telaoDisplay();
  if (!d) { if (tel.isFullScreen() || force) telaoWindowed(); return; }
  if (!force && tel.isFullScreen() && onDisplay(d)) return; // já está certo: não mexe (evita piscar)
  return serial(async () => {
    if (!tel || tel.isDestroyed()) return;
    tel.setAlwaysOnTop(false);
    await leaveFull();
    // primeiro entra no monitor com uma janela menor (monitores com escala diferente, 100% e 125%), depois ocupa tudo
    const b = d.workArea;
    tel.setBounds({ x: b.x + 40, y: b.y + 40, width: Math.min(960, b.width - 80), height: Math.min(540, b.height - 80) });
    await wait(150);
    tel.setBounds(d.bounds);
    await wait(80);
    tel.setFullScreen(true);
    await wait(700);
    // não foi? recria a janela já no monitor certo (garantido)
    if (!onDisplay(d)) recreateTelao(d);
    panel?.focus();
  });
}
function recreateTelao(d) {
  const old = tel;
  tel = null;
  try { old?.destroy(); } catch {}
  tel = new BrowserWindow({ x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height, fullscreen: true, show: false, title: 'Telão · Projeção ADPC', icon: ICON, autoHideMenuBar: true, backgroundColor: '#000', webPreferences: { ...SAFE, backgroundThrottling: false } });
  wireTelao();
  tel.once('ready-to-show', () => { tel.show(); panel?.focus(); });
  tel.loadURL(BASE + '/screen.html');
}
function wireTelao() {
  const w = tel;
  lock(w);
  w.on('page-title-updated', (e) => e.preventDefault());
  w.on('closed', () => { if (tel === w) tel = null; });
  w.webContents.on('context-menu', () => telaoMenu());
}
// Botão direito em cima do telão: escolher o monitor, deixar em janela ou fechar
function telaoMenu() {
  const inf = displaysInfo();
  const pick = (t) => () => { writePref({ telao: t }); placeTelao(true); };
  Menu.buildFromTemplate([
    { label: 'Telão em qual monitor?', enabled: false },
    ...inf.displays.map((d) => ({ label: `Monitor ${d.n} · ${d.w}×${d.h}${d.panel ? ' (painel)' : ''}${d.telao ? '  ✓' : ''}`, enabled: !d.panel, click: pick(d.id) })),
    { label: 'Automático (o monitor sem o painel)', type: 'radio', checked: inf.pref === 'auto', click: pick('auto') },
    { label: 'Janela (sem tela cheia)', type: 'radio', checked: inf.pref === 'janela', click: pick('janela') },
    { type: 'separator' },
    { label: 'Mostrar o painel', click: () => { panel?.show(); panel?.focus(); } },
    { label: 'Fechar o telão', click: () => tel?.close() },
  ]).popup({ window: tel });
}
// Ctrl+Alt+M: passa o telão para o próximo monitor (sem ser o do painel); com um monitor só, alterna janela/tela cheia
function nextMonitor() {
  if (!tel) return openTelao();
  const pd = panelDisplay();
  const others = screen.getAllDisplays().filter((d) => d.id !== pd.id);
  if (!others.length) { writePref({ telao: 'janela' }); return telaoWindowed(); }
  const cur = screen.getDisplayMatching(tel.getBounds());
  const i = others.findIndex((d) => d.id === cur.id);
  const next = others[(i + 1) % others.length];
  writePref({ telao: String(next.id) });
  placeTelao(true);
}
// painel → aplicativo (botão "Projetando ▾" → monitores)
ipcMain.handle('telao:info', () => displaysInfo());
ipcMain.handle('telao:set', (_e, target) => {
  target = String(target || 'auto');
  if (target === 'fechar') { tel?.close(); return displaysInfo(); }
  writePref({ telao: target });
  if (tel) placeTelao(true); else openTelao();
  return displaysInfo();
});

// Telas extras (saídas com recortes): uma janela em tela cheia por saída, no monitor escolhido
const outs = new Map();
ipcMain.handle('output:open', (_e, id, monitor) => {
  id = String(id || '').replace(/[^\w-]/g, '').slice(0, 40);
  if (!id) return null;
  const all = screen.getAllDisplays();
  const pd = panelDisplay();
  const td = tel && !tel.isDestroyed() ? screen.getDisplayMatching(tel.getBounds()) : null;
  let d = all.find((x) => String(x.id) === String(monitor));
  if (!d) d = all.find((x) => x.id !== pd.id && (!td || x.id !== td.id)) || null;
  const n = d ? all.indexOf(d) + 1 : 0;
  let w = outs.get(id);
  if (w && !w.isDestroyed()) {
    if (d) { w.setFullScreen(false); w.setBounds(d.bounds); setTimeout(() => w.setFullScreen(true), 400); }
    w.show();
    return { where: d ? 'Monitor ' + n : 'janela' };
  }
  const at = d && d.id !== pd.id ? { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height, fullscreen: true } : { width: 960, height: 540 };
  w = new BrowserWindow({ ...at, show: false, title: 'Tela extra · Projeção ADPC', icon: ICON, autoHideMenuBar: true, backgroundColor: '#000', webPreferences: { ...SAFE, backgroundThrottling: false } });
  lock(w);
  outs.set(id, w);
  w.on('closed', () => outs.delete(id));
  w.once('ready-to-show', () => { w.show(); panel?.focus(); });
  w.loadURL(BASE + '/output.html?id=' + encodeURIComponent(id));
  return { where: d && d.id !== pd.id ? 'Monitor ' + n : 'janela (só há o monitor do painel)' };
});
ipcMain.handle('output:close', (_e, id) => { const w = outs.get(String(id)); if (w && !w.isDestroyed()) w.close(); return true; });

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  migrateOldData();
  // uma cópia antiga (do zip / navegador) ainda ligada nesta porta: pede para ela fechar e liga a do aplicativo
  if (await isUp()) {
    await new Promise((res) => {
      const rq = http.request(BASE + '/api/system/quit', { method: 'POST', headers: { origin: BASE, 'content-type': 'application/json' } }, (r) => { r.resume(); res(); });
      rq.on('error', res);
      rq.end('{}');
    });
    for (let i = 0; i < 30 && (await isUp()); i++) await new Promise((r) => setTimeout(r, 300));
  }
  startServer();
  if (!(await waitReady())) {
    dialog.showErrorBox('Projeção ADPC', 'O sistema não conseguiu abrir.\nVeja o arquivo sistema.log em:\n' + DATA);
    return app.quit();
  }
  openPanel();
  panel.once('show', () => { if (telaoDisplay()) openTelao(); });
  // ligou/desligou o projetor ou mudou o modo do Windows (Win+P): reposiciona o telão sem nunca cobrir o painel
  const relayout = () => setTimeout(() => { if (tel) placeTelao(); else if (telaoDisplay()) openTelao(); }, 900);
  screen.on('display-added', relayout);
  screen.on('display-removed', relayout);
  screen.on('display-metrics-changed', () => { if (tel) setTimeout(() => placeTelao(), 600); });
  // socorro: Ctrl+Alt+T tira o telão da tela cheia e traz o painel (funciona mesmo com o telão por cima)
  globalShortcut.register('Control+Alt+T', () => { if (tel?.isFullScreen()) telaoWindowed(); else if (tel) placeTelao(true); panel?.show(); panel?.focus(); });
  globalShortcut.register('Control+Alt+M', nextMonitor);
});

app.on('before-quit', () => { quitting = true; try { globalShortcut.unregisterAll(); } catch {} try { server?.kill(); } catch {} });
app.on('window-all-closed', () => app.quit());
