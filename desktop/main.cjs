'use strict';
const { app, BrowserWindow, ipcMain, dialog } = require('../tauri/protocol.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { NativeInference } = require('../tauri/models.cjs');
const { searchWeb } = require('./web-search.cjs');
let win, inference, inferenceDirectory;
const inferenceRuntimes = new Map();

function trusted(event) {
  const frame = event.senderFrame;
  if (!win || event.sender !== win.webContents || frame !== event.sender.mainFrame ||
      !/^atlas:\/\/app\/(?:index|Atlas-CHAT)\.html$/.test(frame.url)) throw new Error('Untrusted caller.');
}
function handle(name, fn) {
  ipcMain.handle('atlas:' + name, (event, value) => { trusted(event); return fn(value); });
}
function inferenceFor(value = {}) {
  const runtimeId = value?.runtimeId || 'primary';
  if (runtimeId === 'primary') return inference;
  if (typeof runtimeId !== 'string' || !/^secondary:[\w:.-]{1,120}$/.test(runtimeId)) throw new Error('Invalid local model session.');
  let runtime = inferenceRuntimes.get(runtimeId);
  if (!runtime) {
    if (inferenceRuntimes.size >= 2) throw new Error('Only one secondary model can be loaded.');
    runtime = new NativeInference({ directory: inferenceDirectory,
      emit: event => { if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('atlas:inference-event', { ...event, runtimeId }); } });
    inferenceRuntimes.set(runtimeId, runtime);
  }
  return runtime;
}
async function downloadZip(entries, defaultPath, filters) {
  const { zipSync } = require('fflate');
  const choice = await dialog.showSaveDialog(win, { defaultPath, filters });
  if (choice.canceled || !choice.filePath) return false;
  await fs.writeFile(choice.filePath, zipSync(entries, { level: 6 }));
  return true;
}
const chatSearches = new Map();
async function chatSearch(value) {
  const id = value?.id;
  if (typeof id !== 'string' || !/^[a-f\d-]{36}$/i.test(id)) {
    throw new Error('Invalid web search identifier.');
  }
  if (value.cancel === true) {
    chatSearches.get(id)?.abort();
    return true;
  }
  if (chatSearches.has(id) || chatSearches.size >= 2) throw new Error('Wait for the current web search to finish.');
  const controller = new AbortController();
  chatSearches.set(id, controller);
  try {
    if(value.scope==='places'){
      if(!/^(?:(?:node|way|relation)\(id:\d{1,16}(?:,\d{1,16}){0,7}\);){1,3}$/.test(value.query))throw Error('Invalid place identifiers.');
      const data='[out:json][timeout:5];('+value.query+');out tags;';
      const response=await fetch('https://overpass.private.coffee/api/interpreter?'+new URLSearchParams({data}),{
        headers:{'User-Agent':'AtlasChat/3.2 (https://github.com/tarifasilva999-cpu/AtlasChat-Tauri)',Accept:'application/json'},
        redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(4500)])
      });
      if(!response.ok)throw Error('Place details unavailable.');
      return await response.json();
    }
    return await searchWeb(value.query, controller.signal);
  }
  finally { chatSearches.delete(id); }
}
app.whenReady().then(async () => {
  inferenceDirectory = path.join(app.getPath('userData'), 'native-ai');
  inference = new NativeInference({ directory: inferenceDirectory,
    emit: event => { if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('atlas:inference-event', { ...event, runtimeId: 'primary' }); } });
  inferenceRuntimes.set('primary', inference);
  handle('inferenceInfo', () => inference.info());
  handle('inferenceLoad', value => inferenceFor(value).load(value));
  handle('inferenceContext', async value => {
    try { return { ok: true, ...await inferenceFor(value).planContext(value) }; }
    catch (error) { return { ok: false, message: String(error.message || error), code: error.code }; }
  });
  handle('inferenceComplete', async value => {
    try { return { ok: true, ...await inferenceFor(value).complete(value) }; }
    catch (error) { return { ok: false, message: String(error.message || error), code: error.code, timeout: error.code === 'TIMEOUT' }; }
  });
  handle('inferenceCancel', value => inferenceFor(value).cancel(value));
  handle('inferenceUnload', async value => {
    const runtimeId = value?.runtimeId || 'primary', runtime = inferenceFor(value);
    await runtime.unload(value);
    if (runtimeId !== 'primary' && !runtime.server && !runtime.loading && !runtime.jobs.size) inferenceRuntimes.delete(runtimeId);
    return true;
  });
  handle('exportBackup', async backup => {
    if (!backup || backup.format !== 'AtlasBackup' || !Array.isArray(backup.chats)) throw new Error('Invalid backup.');
    const text = JSON.stringify(backup);
    if (Buffer.byteLength(text) > 20 * 1024 * 1024) throw new Error('Chat backup is too large.');
    const entries = {
      'backup.json': Buffer.from(text),
      'bundle.json': Buffer.from(JSON.stringify({ format: 'AtlasBundle', version: 3 }))
    };
    return downloadZip(entries, 'Atlas.atlasbundle', [{ name: 'Atlas chat backup', extensions: ['atlasbundle'] }]);
  });
  handle('importBackup', async () => {
    const choice = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Atlas chat backup', extensions: ['atlasbundle', 'atlasbackup', 'json'] }] });
    if (choice.canceled) return null;
    const stat = await fs.stat(choice.filePaths[0]);
    if (stat.size > 50 * 1024 * 1024) throw new Error('Backup exceeds 50 MB.');
    const bytes = await fs.readFile(choice.filePaths[0]);
    if (/\.(?:atlasbackup|json)$/i.test(choice.filePaths[0])) return JSON.parse(bytes.toString('utf8'));
    const { unzipSync } = require('fflate');
    let backupBytes = 0;
    const data = unzipSync(bytes, { filter: file => {
      if (file.name !== 'backup.json' && file.name !== 'bundle.json') return false;
      backupBytes += file.originalSize;
      if (backupBytes > 50 * 1024 * 1024) throw new Error('Backup exceeds 50 MB.');
      return true;
    } });
    const parse = name => JSON.parse(Buffer.from(data[name] || []).toString('utf8'));
    const header = parse('bundle.json');
    if (header.format !== 'AtlasBundle' || ![1, 2, 3].includes(header.version)) {
      throw new Error('Unsupported Atlas chat backup.');
    }
    return parse('backup.json');
  });
  handle('research', chatSearch);
  win = new BrowserWindow();
  await win.loadURL();
  const unloadInferenceRuntimes = () => Promise.all([...inferenceRuntimes.values()].map(runtime => runtime.unload().catch(() => {})));
  win.on('closed', () => { void unloadInferenceRuntimes(); });
  win.webContents.on('render-process-gone', () => { void unloadInferenceRuntimes(); });
});
app.on('before-quit', () => { for (const request of chatSearches.values()) request.abort(); });
app.on('window-all-closed', () => app.quit());
