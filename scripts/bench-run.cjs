// Runs scripts/bench.ts in Electron and prints the timings (median / worst, in ms):
//   npm run dev                                  (in one terminal)
//   npx electron scripts/bench-run.cjs           (in another)
// Add 'small', 'medium' or 'big' to measure one plan only, and a URL to measure another server.
// The window isn't shown, and uses a temporary profile, so it leaves your own settings alone.

const { app, BrowserWindow } = require('electron');
const { rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const url = process.argv.slice(2).find((a) => a.startsWith('http')) ?? 'http://localhost:5173/';
const sizes = { small: '4, 3', medium: '8, 6', big: '16, 12' };
const only = process.argv.find((a) => a in sizes);
const profile = join(tmpdir(), 'sdraw-bench-profile');
rmSync(profile, { recursive: true, force: true }); // Electron still writes to it while exiting, so tidy up at the start
app.setPath('userData', profile);

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { backgroundThrottling: false } });
  let code = 0;
  try {
    // The dev server may reload the page while it gets ready.
    await win.loadURL(url).catch(() => new Promise((r) => setTimeout(r, 1000)).then(() => win.loadURL(url)));
    for (const size of only ? [sizes[only]] : Object.values(sizes)) {
      const r = await win.webContents.executeJavaScript(
        `import('/scripts/bench.ts').then((m) => m.bench(${size})).catch((e) => ({ error: String(e.stack || e) }))`);
      if (r.error) code = 1;
      console.log(JSON.stringify(r, null, 1));
    }
    const gpu = await app.getGPUInfo('basic').catch(() => null);
    console.log('graphics:', JSON.stringify(gpu?.gpuDevice?.find((d) => d.active) ?? null), app.getGPUFeatureStatus().webgl);
  } catch (e) {
    console.error(e);
    code = 1;
  }
  win.destroy();
  app.exit(code);
});
