// Aplicativo do Windows (Electron): abre o sistema como um programa, sem navegador e sem janela preta.
//  • liga o servidor escondido (o mesmo de sempre) usando o Node que vem dentro do aplicativo
//  • abre o painel numa janela própria e o telão em tela cheia no projetor (2º monitor), sozinho
//  • funciona sem internet; os dados ficam em %LOCALAPPDATA%\ProjecaoIgreja\dados (atualizar/reinstalar não apaga)
//  • depois de uma atualização pelo botão "Atualizar", religa o servidor e recarrega as janelas
import { app, BrowserWindow, screen, shell, Menu, dialog } from 'electron';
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

app.setAppUserModelId('br.org.adpcmacae.projecao');
// vídeo e playback tocam com som assim que vão para o telão
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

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
function startServer() {
  fs.mkdirSync(DATA, { recursive: true });
  const log = fs.openSync(path.join(DATA, 'sistema.log'), 'a');
  server = spawn(process.execPath, ['--no-warnings', path.join(ROOT, 'server', 'index.js')], {
    cwd: ROOT,
    windowsHide: true,
    stdio: ['ignore', log, log],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: String(PORT), DATA_DIR: DATA, PROJECAO_LAUNCHER: '1', PROJECAO_APP: '1' },
  });
  server.on('exit', async (code) => {
    server = null;
    if (quitting) return;
    if (code === RESTART_CODE) {
      // atualização instalada: religa e recarrega as janelas com a versão nova
      startServer();
      if (await waitReady()) { panel?.reload(); tel?.reload(); }
      return;
    }
    if (code === 0) { quitting = true; return app.quit(); } // "Fechar o sistema"
    // outra cópia já está ligada nesta porta: segue usando ela
    if (await isUp()) return;
    const now = Date.now();
    crashTimes.push(now);
    while (crashTimes.length && now - crashTimes[0] > 60000) crashTimes.shift();
    if (crashTimes.length <= 5) { setTimeout(startServer, 1500); return; }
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

// ---------------------------------------------------------------- janelas
const SAFE = { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false };
const external = () => { const p = screen.getPrimaryDisplay(); return screen.getAllDisplays().find((d) => d.id !== p.id) || null; };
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
  });
}
function openPanel() {
  panel = new BrowserWindow({ width: 1440, height: 900, minWidth: 1100, minHeight: 620, show: false, title: 'Projeção ADPC', icon: ICON, autoHideMenuBar: true, backgroundColor: '#0b0f17', webPreferences: SAFE });
  lock(panel);
  panel.once('ready-to-show', () => { panel.maximize(); panel.show(); });
  panel.on('page-title-updated', (e) => e.preventDefault());
  panel.on('closed', () => { panel = null; app.quit(); });
  panel.loadURL(BASE + '/');
}
// Telão: em tela cheia no projetor; sem projetor, abre numa janela que você arrasta (F11 = tela cheia)
function openTelao() {
  const ext = external();
  if (tel && !tel.isDestroyed()) {
    if (ext) placeTelao(ext);
    tel.show();
    tel.focus();
    return;
  }
  tel = new BrowserWindow({ width: 960, height: 540, show: false, title: 'Telão · Projeção ADPC', icon: ICON, autoHideMenuBar: true, backgroundColor: '#000', frame: !ext, webPreferences: { ...SAFE, backgroundThrottling: false } });
  lock(tel);
  tel.on('page-title-updated', (e) => e.preventDefault());
  tel.on('closed', () => { tel = null; });
  tel.once('ready-to-show', () => { if (ext) placeTelao(ext); tel.show(); if (panel) panel.focus(); });
  tel.loadURL(BASE + '/screen.html');
}
function placeTelao(d) {
  if (!tel) return;
  tel.setFullScreen(false);
  tel.setBounds(d.bounds);
  tel.setFullScreen(true);
  tel.setAlwaysOnTop(true, 'screen-saver');
}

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
  if (external()) openTelao();
  // ligou o projetor com o sistema aberto: o telão vai sozinho para ele
  screen.on('display-added', () => setTimeout(() => { const ext = external(); if (ext) { if (tel) placeTelao(ext); else openTelao(); } }, 800));
  screen.on('display-removed', () => {
    if (!tel || external()) return;
    tel.setAlwaysOnTop(false);
    tel.setFullScreen(false);
    const wa = screen.getPrimaryDisplay().workArea;
    tel.setBounds({ x: wa.x + 40, y: wa.y + 40, width: 960, height: 540 });
  });
});

app.on('before-quit', () => { quitting = true; try { server?.kill(); } catch {} });
app.on('window-all-closed', () => app.quit());
