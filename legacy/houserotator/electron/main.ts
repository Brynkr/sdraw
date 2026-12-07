import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

interface FileFilter { name: string; extensions: string[] }

let win: BrowserWindow | null = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    useContentSize: true,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#f4f5f7',
    title: 'HouseRotator',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else if (!app.isPackaged && process.env.NODE_ENV === 'development') {
    void win.loadURL('http://localhost:5173');
  } else {
    void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('closed', () => { win = null; });
}

ipcMain.handle('file:open', async (_e, opts: { filters?: FileFilter[]; title?: string }) => {
  if (!win) return null;
  const res = await dialog.showOpenDialog(win, {
    title: opts?.title,
    properties: ['openFile'],
    filters: opts?.filters,
  });
  if (res.canceled || res.filePaths.length === 0) return null;
  const p = res.filePaths[0];
  const buf = await fs.readFile(p);
  return { name: path.basename(p), path: p, data: new Uint8Array(buf) };
});

ipcMain.handle(
  'file:save',
  async (_e, opts: { defaultName?: string; filters?: FileFilter[]; data: Uint8Array | string; path?: string }) => {
    if (!win) return null;
    let target = opts.path;
    if (!target) {
      const res = await dialog.showSaveDialog(win, { defaultPath: opts.defaultName, filters: opts.filters });
      if (res.canceled || !res.filePath) return null;
      target = res.filePath;
    }
    const data = typeof opts.data === 'string' ? opts.data : Buffer.from(opts.data);
    await fs.writeFile(target, data);
    return { path: target };
  },
);

ipcMain.handle('window:setTitle', (_e, title: string) => {
  win?.setTitle(title);
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
