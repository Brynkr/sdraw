// Electron main process: window, native menus, file dialogs and file I/O.
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');

const isMac = process.platform === 'darwin';

// Recent Ubuntu (23.10+) can block the user-namespace sandbox Chromium normally uses, so it falls
// back to the chrome-sandbox helper, which only works when it's owned by root with the setuid
// bit. The .deb install sets that up; the unpacked build, the AppImage and `npm start` can't,
// and Electron would abort on launch. In just that case, run without the OS-level sandbox.
// SDraw only ever loads its own local files (navigation is blocked), and the page still runs
// with context isolation and no Node access.
//
// The kernel setting alone isn't enough to decide: a process with an AppArmor profile that
// allows user namespaces (the .deb's, or a parent app's) can still sandbox, and forcing
// no-sandbox there is worse than useless (it has crashed the renderer). So when the setting
// says "restricted", actually try a user namespace and keep the sandbox if it works.
if (process.platform === 'linux') {
  const nodeFs = require('node:fs');
  const readFlag = (f) => { try { return nodeFs.readFileSync(f, 'utf8').trim(); } catch { return null; } };
  const usernsBlocked = readFlag('/proc/sys/kernel/apparmor_restrict_unprivileged_userns') === '1'
    || readFlag('/proc/sys/kernel/unprivileged_userns_clone') === '0';
  let helperOk = false;
  try {
    const st = nodeFs.statSync(path.join(path.dirname(process.execPath), 'chrome-sandbox'));
    helperOk = st.uid === 0 && (st.mode & 0o4000) !== 0;
  } catch { /* no helper */ }
  const usernsWorks = () => {
    try {
      return require('node:child_process').spawnSync('unshare', ['--user', '--map-root-user', 'true'], { timeout: 3000 }).status === 0;
    } catch { return false; }
  };
  if (usernsBlocked && !helperOk && !usernsWorks()) app.commandLine.appendSwitch('no-sandbox');
}
const devUrl = process.env.SDRAW_DEV_URL;
// SDRAW_SMOKE=1: load the UI without showing a window, report, and quit (used to check builds).
const smoke = process.env.SDRAW_SMOKE === '1';

/** @type {BrowserWindow | null} */
let win = null;
let docState = { title: 'SDraw', dirty: false, path: null };
let allowClose = false;
let pendingOpen = null; // file passed by the OS before the window was ready

// One running copy; opening another .sdraw hands it to the existing window.
// Smoke tests run beside a normal copy, so they skip the one-copy rule (and its separate profile).
if (smoke) {
  app.setPath('userData', path.join(app.getPath('temp'), 'sdraw-smoke'));
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const file = fileFromArgv(argv);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      if (file) win.webContents.send('open-path', file);
    }
  });
}

function fileFromArgv(argv) {
  return argv.slice(1).find((a) => /\.(sdraw|house\.json)$/i.test(a) && !a.startsWith('-')) ?? null;
}

// macOS delivers files via an event rather than argv.
app.on('open-file', (e, file) => {
  e.preventDefault();
  if (win && win.webContents && !win.webContents.isLoading()) win.webContents.send('open-path', file);
  else pendingOpen = file;
});

function send(cmd) {
  if (win) win.webContents.send('menu', cmd);
}

function buildMenu() {
  const item = (label, cmd, accelerator, extra = {}) => ({ label, accelerator, click: () => send(cmd), ...extra });
  const tool = (label, name, key) => ({ label, accelerator: key, click: () => send(`tool:${name}`), registerAccelerator: false });
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' }, { type: 'separator' }, { role: 'services' }, { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
      ],
    }] : []),
    {
      label: 'File',
      submenu: [
        item('New', 'new', 'CmdOrCtrl+N'),
        item('Open…', 'open', 'CmdOrCtrl+O'),
        {
          label: 'Open Sample House',
          submenu: [item('Bungalow', 'sample:bungalow'), item('Two-storey family house', 'sample:family-house')],
        },
        {
          label: 'Import',
          submenu: [
            item('Plans from PDF (auto-detect)…', 'importPdf', 'CmdOrCtrl+I'),
            item('Image or PDF Page to Trace…', 'importImage'),
            item('DXF Drawing…', 'importDxf'),
          ],
        },
        { type: 'separator' },
        item('Save', 'save', 'CmdOrCtrl+S'),
        item('Save As… (SDraw or HouseRotator)', 'saveAs', 'CmdOrCtrl+Shift+S'),
        { type: 'separator' },
        item('Export as SVG…', 'exportSvg', 'CmdOrCtrl+E'),
        item('Export as PNG…', 'exportPng', 'CmdOrCtrl+Shift+E'),
        { type: 'separator' },
        item('Export for HouseRotator (.house.json)…', 'exportHouse'),
        item('Export 3D Model (GLB)…', 'exportGlb'),
        { type: 'separator' },
        isMac ? { role: 'close' } : item('Exit', 'close', 'Alt+F4', { registerAccelerator: false }),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        item('Undo', 'undo', 'CmdOrCtrl+Z'),
        item('Redo', 'redo', isMac ? 'Cmd+Shift+Z' : 'Ctrl+Y'),
        ...(isMac ? [] : [item('Redo', 'redo', 'Ctrl+Shift+Z', { visible: false })]),
        { type: 'separator' },
        item('Cut', 'cut', 'CmdOrCtrl+X'),
        item('Copy', 'copy', 'CmdOrCtrl+C'),
        item('Paste', 'paste', 'CmdOrCtrl+V'),
        item('Duplicate', 'duplicate', 'CmdOrCtrl+D'),
        item('Delete', 'delete', isMac ? 'Backspace' : 'Delete', { registerAccelerator: false }),
        { type: 'separator' },
        item('Select All', 'selectAll', 'CmdOrCtrl+A'),
        item('Deselect', 'deselect', 'Escape', { registerAccelerator: false }),
        { type: 'separator' },
        item('Bring to Front', 'front', 'CmdOrCtrl+Shift+]'),
        item('Send to Back', 'back', 'CmdOrCtrl+Shift+['),
      ],
    },
    {
      label: 'Tools',
      submenu: [
        tool('Select', 'select', 'V'), tool('Pan', 'pan', 'H'), { type: 'separator' },
        tool('Wall', 'wall', 'W'), tool('Door', 'door', 'O'), tool('Window', 'window', 'N'), tool('Room', 'room', 'M'), tool('Land Boundary', 'boundary', 'B'), { type: 'separator' },
        tool('Line', 'line', 'L'), tool('Polyline', 'poly', 'P'),
        tool('Rectangle', 'rect', 'R'), tool('Ellipse', 'ellipse', 'E'), { type: 'separator' },
        tool('Dimension', 'dim', 'D'), tool('Text', 'text', 'T'),
      ],
    },
    {
      label: 'View',
      submenu: [
        item('Zoom In', 'zoomIn', 'CmdOrCtrl+='),
        item('Zoom In', 'zoomIn', 'CmdOrCtrl+Plus', { visible: false }),
        item('Zoom Out', 'zoomOut', 'CmdOrCtrl+-'),
        item('Zoom to Fit', 'zoomFit', 'CmdOrCtrl+0'),
        item('Zoom to Selection', 'zoomSelection', 'CmdOrCtrl+2'),
        item('Actual Printed Size', 'zoomActual', 'CmdOrCtrl+1'),
        { type: 'separator' },
        item('Show 3D View', 'view3d', 'F3', { registerAccelerator: false }),
        item('3D View Only', 'view3dOnly', 'Shift+F3', { registerAccelerator: false }),
        { type: 'separator' },
        item('Show Grid', 'toggleGrid', "CmdOrCtrl+'"),
        item('Snap to Grid', 'toggleSnap', 'CmdOrCtrl+Shift+\''),
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { label: 'Developer Tools', accelerator: isMac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I', click: () => win?.webContents.toggleDevTools() },
      ],
    },
    ...(isMac ? [{ role: 'windowMenu' }] : []),
    {
      role: 'help',
      submenu: [
        { label: 'Keyboard Shortcuts', click: () => showShortcuts() },
        ...(isMac ? [] : [{ type: 'separator' }, { label: 'About SDraw', click: () => showAbout() }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function showShortcuts() {
  const mod = isMac ? '⌘' : 'Ctrl+';
  dialog.showMessageBox(win, {
    type: 'info',
    title: 'Keyboard shortcuts',
    message: 'Keyboard shortcuts',
    detail: [
      'Tools: V select · H pan · W wall · O door · N window · M room · B land boundary · L line · P polyline · R rectangle · E ellipse · D dimension · T text',
      'Doors & windows: click a wall; point at either side to choose the swing; Tab flips the hinge; type a distance from the nearer wall end.',
      'Moving a wall, or dragging its end, stretches the walls joined to it.',
      'F3: show/hide the 3D view beside the plan · Shift+F3: 3D on its own.',
      '',
      'While drawing, just type a length and press Enter — e.g. 3600, 3.6m, 12\'6", or 3600<90 for an angle.',
      'Rectangles take a size: 3600, 2400.',
      'Shift: lock to 45° · Alt: no snapping · Tab (dimension): horizontal / vertical / aligned',
      'Enter or double-click: finish a wall run or polyline · Esc: cancel',
      '',
      `Space+drag or middle-drag: pan · Scroll/pinch: zoom · ${mod}0: fit`,
      `Arrows: nudge by grid (Shift ×10) · ${mod}D: duplicate · Delete: remove`,
    ].join('\n'),
  });
}

function showAbout() {
  dialog.showMessageBox(win, {
    type: 'info', title: 'About SDraw', message: `SDraw ${app.getVersion()}`,
    detail: 'Simple, precise drawing for floor plans and diagrams.',
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 800,
    minHeight: 500,
    show: false,
    backgroundColor: '#f5f5f7',
    title: 'SDraw',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  allowClose = false;
  win.once('ready-to-show', () => { if (!smoke) win?.show(); });
  if (smoke) {
    win.webContents.on('console-message', (e) => console.log(`[renderer ${e.level}] ${e.message}`));
    win.webContents.on('render-process-gone', (_e, d) => { console.log('SMOKE renderer gone', JSON.stringify(d)); app.exit(1); });
    win.webContents.once('did-finish-load', async () => {
      const sizes = await win.webContents.executeJavaScript(
        `new Promise(r => setTimeout(() => r(['app', 'main', 'stage', 'canvas', 'sidebar', 'view3d'].map((id) => {
          const e = document.getElementById(id); const b = e && e.getBoundingClientRect();
          return id + ':' + (b ? Math.round(b.width) + 'x' + Math.round(b.height) : '-');
        }).join(' ') + ' canvasPx:' + document.getElementById('canvas').width + 'x' + document.getElementById('canvas').height), 400))`).catch((e) => String(e));
      console.log('SMOKE sizes', sizes);
      const report = await win.webContents.executeJavaScript(
        `new Promise(r => setTimeout(() => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3' })); // open the 3D view
          setTimeout(() => {
            const c3 = document.querySelector('#view3d canvas');
            r({ title: document.title, bridge: !!window.sdraw, platform: window.sdraw && window.sdraw.platform,
                tools: document.querySelectorAll('#toolbar .tool').length, canvas: document.getElementById('canvas').width,
                view3d: !!c3, webgl: !!(c3 && (c3.getContext('webgl2') || c3.getContext('webgl'))) });
          }, 2000);
        }, 500))`).catch((err) => ({ error: String(err) }));
      // SDRAW_SMOKE_PDF=<file>: also drop that PDF on the window and report what the import dialog says.
      if (process.env.SDRAW_SMOKE_PDF && !report.error) {
        const b64 = (await fs.readFile(process.env.SDRAW_SMOKE_PDF)).toString('base64');
        report.pdf = await win.webContents.executeJavaScript(`(async () => {
          const bytes = Uint8Array.from(atob('${b64}'), (c) => c.charCodeAt(0));
          const dt = new DataTransfer();
          dt.items.add(new File([bytes], 'smoke.pdf', { type: 'application/pdf' }));
          window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, cancelable: true }));
          await new Promise((r) => setTimeout(r, 6000));
          const d = document.querySelector('dialog.modal');
          return d ? d.innerText.replace(/\\s+/g, ' ').slice(0, 300) : 'no dialog';
        })()`).catch((err) => 'error: ' + err);
      }
      console.log('SMOKE', JSON.stringify(report));
      app.exit(report.error ? 1 : 0);
    });
  }

  // Links open in the real browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  win.webContents.on('did-finish-load', () => {
    const file = pendingOpen ?? fileFromArgv(process.argv);
    pendingOpen = null;
    if (file) win?.webContents.send('open-path', path.resolve(file));
  });

  win.on('close', (e) => {
    if (docState.dirty && !allowClose) {
      e.preventDefault();
      send('close'); // renderer asks Save / Don't Save / Cancel, then calls closeWindow
    }
  });
  win.on('closed', () => { win = null; });

  if (devUrl) win.loadURL(devUrl);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

// ---------------------------------------------------------------- IPC

const nameOf = (p) => path.basename(p);

ipcMain.handle('open-file', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Open drawing',
    properties: ['openFile'],
    filters: [
      { name: 'Drawings and HouseRotator projects', extensions: ['sdraw', 'json'] },
      { name: 'SDraw drawing', extensions: ['sdraw'] }, { name: 'HouseRotator project', extensions: ['json'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  app.addRecentDocument(p);
  return { path: p, name: nameOf(p), data: await fs.readFile(p, 'utf8') };
});

ipcMain.handle('open-binary', async (_e, title, filters) => {
  const r = await dialog.showOpenDialog(win, { title, properties: ['openFile'], filters: [...filters, { name: 'All files', extensions: ['*'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  return { path: p, name: nameOf(p), data: await fs.readFile(p) };
});

ipcMain.handle('read-file', async (_e, p) => {
  if (typeof p !== 'string') throw new Error('Bad path');
  app.addRecentDocument(p);
  return { path: p, name: nameOf(p), data: await fs.readFile(p, 'utf8') };
});

async function writeFileSafely(p, data) {
  // Write to a temp file then rename, so a crash never leaves a half-written drawing.
  const tmp = `${p}.${process.pid}.tmp`;
  await fs.writeFile(tmp, typeof data === 'string' ? data : Buffer.from(data));
  await fs.rename(tmp, p);
}

ipcMain.handle('save-file', async (_e, p, data) => {
  if (typeof p !== 'string') throw new Error('Bad path');
  await writeFileSafely(p, data);
  return { path: p, name: nameOf(p) };
});

ipcMain.handle('save-file-as', async (_e, defaultName, data, filters) => {
  const r = await dialog.showSaveDialog(win, {
    defaultPath: docState.path ? path.join(path.dirname(docState.path), defaultName) : defaultName,
    filters,
  });
  if (r.canceled || !r.filePath) return null;
  let p = r.filePath;
  const ext = filters?.[0]?.extensions?.[0];
  if (ext && path.extname(p).toLowerCase() !== `.${ext}`) p += `.${ext}`;
  await writeFileSafely(p, data);
  if (ext === 'sdraw') app.addRecentDocument(p);
  return { path: p, name: nameOf(p) };
});

ipcMain.handle('choose-save-path', async (_e, defaultName, filters) => {
  const r = await dialog.showSaveDialog(win, {
    defaultPath: docState.path ? path.join(path.dirname(docState.path), defaultName) : defaultName,
    filters,
  });
  if (r.canceled || !r.filePath) return null;
  // No extension typed: it's a drawing. (Name it .house.json to save a HouseRotator project.)
  const p = path.extname(r.filePath) ? r.filePath : `${r.filePath}.sdraw`;
  return { path: p, name: nameOf(p) };
});

ipcMain.handle('ask-unsaved', async (_e, name) => {
  const r = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: ['Save', "Don't Save", 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    message: `Do you want to save the changes you made to “${name}”?`,
    detail: "Your changes will be lost if you don't save them.",
  });
  return ['save', 'discard', 'cancel'][r.response];
});

ipcMain.handle('show-error', async (_e, message) => {
  await dialog.showMessageBox(win, { type: 'error', message: String(message) });
});

ipcMain.on('set-state', (_e, state) => {
  docState = state;
  if (!win) return;
  win.setTitle(state.title);
  if (isMac) {
    win.setDocumentEdited(!!state.dirty);
    win.setRepresentedFilename(state.path ?? '');
  }
});

ipcMain.on('native-edit', (_e, cmd) => {
  const wc = win?.webContents;
  if (wc && ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].includes(cmd)) wc[cmd]();
});

ipcMain.on('close-window', () => {
  allowClose = true;
  win?.close();
});

// ---------------------------------------------------------------- lifecycle

app.whenReady().then(() => {
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});
