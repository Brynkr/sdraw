// Exposes a small, explicit API to the drawing UI. The page never gets Node access.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sdraw', {
  platform: process.platform,
  openFile: () => ipcRenderer.invoke('open-file'),
  readFile: (path) => ipcRenderer.invoke('read-file', path),
  saveFile: (path, data) => ipcRenderer.invoke('save-file', path, data),
  saveFileAs: (defaultName, data, filters) => ipcRenderer.invoke('save-file-as', defaultName, data, filters),
  openBinary: (title, filters) => ipcRenderer.invoke('open-binary', title, filters),
  chooseSavePath: (defaultName, filters) => ipcRenderer.invoke('choose-save-path', defaultName, filters),
  askUnsaved: (name) => ipcRenderer.invoke('ask-unsaved', name),
  showError: (message) => ipcRenderer.invoke('show-error', message),
  setState: (state) => ipcRenderer.send('set-state', state),
  setPerformance: (mode) => ipcRenderer.send('set-performance', mode),
  onMenu: (cb) => ipcRenderer.on('menu', (_e, cmd) => cb(cmd)),
  onOpenPath: (cb) => ipcRenderer.on('open-path', (_e, p) => cb(p)),
  nativeEdit: (cmd) => ipcRenderer.send('native-edit', cmd),
  closeWindow: () => ipcRenderer.send('close-window'),
});
