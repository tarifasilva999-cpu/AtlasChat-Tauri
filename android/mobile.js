'use strict';
(() => {
  const listeners = new Set();
  const pending = new Map();
  let serial = 0;
  const connected = new Promise(resolve => {
    function connect(event) {
      if (event.data !== 'atlas-android' || event.source || !event.ports[0]) return;
      window.removeEventListener('message', connect);
      const port = event.ports[0];
      port.onmessage = ({data}) => {
        const {id, result, error, event} = JSON.parse(data);
        if (event) {
          for (const listener of listeners) listener(event);
          return;
        }
        const task = pending.get(id);
        pending.delete(id);
        if (error) task?.reject(new Error(error));
        else task?.resolve(result);
      };
      resolve(port);
    }
    window.addEventListener('message', connect);
  });
  async function call(method, value = {}) {
    const port = await connected;
    const id = ++serial;
    return new Promise((resolve, reject) => {
      pending.set(id, {resolve, reject});
      port.postMessage(JSON.stringify({id, method, value}));
    });
  }
  const swatch = document.createElement('div');
  swatch.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;background:var(--bg)';
  document.body.append(swatch);
  let lastColor;
  function syncSurface() {
    const rgb = getComputedStyle(swatch).backgroundColor.match(/\d+/g);
    if (!rgb) return;
    const color = Number(rgb[0])*65536 + Number(rgb[1])*256 + Number(rgb[2]);
    if (lastColor === color) return;
    lastColor = color;
    call('surface', {color});
  }
  new MutationObserver(syncSurface).observe(document.documentElement, {attributeFilter:['data-theme','data-oled']});
  syncSurface();
  const bridge = {
    position: value=>call('position',value),
    async research(value) {
      if (value.cancel) return [];
      if (value.scope==='places') return JSON.parse(await call('research',value));
      return parseSearchPage(await call('research',value));
    },
    onInference(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    exportBackup: data => call('save', {name:'Luminosity.json', text:JSON.stringify(data)}),
    importBackup: async () => {
      const file = await new Promise(resolve => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'application/json';
        input.onchange = () => resolve(input.files[0]);
        input.oncancel = () => resolve(null);
        input.click();
      });
      return file && JSON.parse(await file.text());
    }
  };
  for (const method of ['inferenceLoad','inferenceComplete','inferenceContext','inferenceCancel','inferenceUnload','inferenceInfo']) {
    bridge[method] = value => call(method, value);
  }
  window.atlasDesktop = Object.freeze(bridge);
  document.addEventListener('click', async event => {
    const link = event.target.closest('a[download]');
    if (!link || !/^(blob:|data:)/.test(link.href)) return;
    event.preventDefault();
    const blob = await (await fetch(link.href)).blob();
    const reader = new FileReader();
    reader.onload = () => call('save', {name:link.download, base64:reader.result.split(',')[1]});
    reader.readAsDataURL(blob);
  }, true);
  async function checkForUpdates() {
    const version = await call('update');
    if (!version) return false;
    const update = {version, async downloadAndInstall(report) {
      report({event:'Started'});
      await call('install');
      report({event:'Finished'});
    }};
    window.dispatchEvent(new CustomEvent('atlas:tauri-update-available', {detail:{update}}));
    return true;
  }
  window.atlasTauriUpdater = {checkForUpdates};
  window.addEventListener('load', () => checkForUpdates().catch(() => {}));
  window.androidBack = () => {
    if (window.AtlasMapView?.back()) return true;
    const dialog = document.querySelector('dialog[open]');
    if (dialog) { dialog.close(); return true; }
    const close = document.querySelector('.scrim.show [data-close]');
    if (close) { close.click(); return true; }
    if (document.querySelector('.sidebar-open')) { document.querySelector('#sidebarClose').click(); return true; }
    const overlay = document.querySelector('#settingsModal.show, #modelPicker.show, .mobile-scrim.show, .artifact-panel.open, [aria-expanded="true"]');
    if (!overlay && document.activeElement === document.body) return false;
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    document.activeElement?.blur();
    return true;
  };
})();
