// Ponte mínima entre o painel e o aplicativo: só para escolher o monitor do telão.
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('projApp', {
  telaoInfo: () => ipcRenderer.invoke('telao:info'),
  setTelao: (target) => ipcRenderer.invoke('telao:set', String(target)),
  // telas extras (saídas)
  openOutput: (id, monitor) => ipcRenderer.invoke('output:open', String(id), String(monitor || 'auto')),
  closeOutput: (id) => ipcRenderer.invoke('output:close', String(id)),
  // caminho do arquivo no computador (vídeo grande entra sem ser copiado pela rede)
  pathOf: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
});
