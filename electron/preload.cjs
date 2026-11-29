// Ponte mínima entre o painel e o aplicativo: só para escolher o monitor do telão.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('projApp', {
  telaoInfo: () => ipcRenderer.invoke('telao:info'),
  setTelao: (target) => ipcRenderer.invoke('telao:set', String(target)),
});
