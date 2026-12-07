import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('houseRotator', {
  isDesktop: true,
  openFile: (opts: { filters?: { name: string; extensions: string[] }[]; title?: string }) =>
    ipcRenderer.invoke('file:open', opts),
  saveFile: (opts: {
    defaultName?: string;
    filters?: { name: string; extensions: string[] }[];
    data: Uint8Array | string;
    path?: string;
  }) => ipcRenderer.invoke('file:save', opts),
  setTitle: (title: string) => ipcRenderer.invoke('window:setTitle', title),
});
