'use strict';
const readline = require('node:readline');
const { EventEmitter } = require('node:events');
const pending = new Map(), handlers = new Map();
let next = 0, shuttingDown = false, window;
const send = value => process.stdout.write(JSON.stringify(value) + '\n');
const imageRuntime = new (require('./image-runtime.cjs').ImageRuntime)(require('node:path').join(process.env.ATLAS_DATA_DIR, 'image-1.1'), value => send({ type: 'inference', value }));
console.log = (...args) => console.error(...args);
function native(name, value) {
  const id = ++next;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); send({ type: 'native', id, name, value }); });
}
const app = new EventEmitter();
app.getPath = name => { if (name !== 'userData') throw Error('Unsupported application path'); return process.env.ATLAS_DATA_DIR; };
app.whenReady = () => Promise.resolve();
app.quit = () => { void shutdown(); };
async function shutdown() {
  if (shuttingDown) return; shuttingDown = true;
  imageRuntime.cancel();
  app.emit('before-quit');
  try { await require('./models.cjs').unloadAll(); } finally { process.exit(0); }
}
class BrowserWindow extends EventEmitter {
  constructor() {
    super();
    this.webContents = new EventEmitter();
    this.webContents.isDestroyed = () => shuttingDown;
    this.webContents.send = (_name, value) => send({ type: 'inference', value });
    this.webContents.mainFrame = { url: 'atlas://app/Atlas-CHAT.html' };
    window = this;
  }
  async loadURL() { send({ type: 'ready' }); }
  isDestroyed() { return shuttingDown; }
}
const ipcMain = { handle: (name, handler) => { handlers.set(name.slice(6), handler); } };
const dialog = {
  showSaveDialog: (_win, options) => native('dialogSave', options),
  showOpenDialog: (_win, options) => native('dialogOpen', options)
};
readline.createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', async line => {
  let message;
  try {
    if (line.length > 80 * 1024 ** 2) throw Error('IPC request too large');
    message = JSON.parse(line);
    if (message.type === 'nativeResult') {
      const item = pending.get(message.id); if (!item) return; pending.delete(message.id);
      message.error ? item.reject(Error(message.error)) : item.resolve(message.value); return;
    }
    if (message.name === '_shutdown') { await shutdown(); return; }
    if (message.name === 'poemCacheInfo') { send({type:'result',id:message.id,value:await require('./poem-server.cjs').info()}); return; }
    if (message.name === 'imagePrepare') { send({type:'result',id:message.id,value:await imageRuntime.prepare()}); return; }
    if (message.name === 'imageGenerate') { send({type:'result',id:message.id,value:await imageRuntime.generate(message.value)}); return; }
    if (message.name === 'imageCancel') { imageRuntime.cancel(); send({type:'result',id:message.id,value:true}); return; }
    const handler = handlers.get(message.name); if (!handler) throw Error('Unknown Atlas operation');
    const value = await handler({ sender: window.webContents, senderFrame: window.webContents.mainFrame }, message.value);
    send({ type: 'result', id: message.id, value: value ?? null });
  } catch (error) { send({ type: 'result', id: message?.id, error: String(error.message || error) }); }
}).on('close', shutdown);
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
module.exports = { app, BrowserWindow, ipcMain, dialog };
