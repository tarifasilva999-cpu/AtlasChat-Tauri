'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('window controls work before desktop migration finishes', async () => {
  const actions = [];
  const buttons = ['minimize', 'toggleMaximize', 'close'].map(windowAction => ({ dataset: { windowAction } }));
  const classes = new Set();
  const document = {
    documentElement: { classList: { add: name => classes.add(name) } },
    querySelectorAll: selector => selector === '[data-window-action]' ? buttons : [],
    addEventListener() {}
  };
  const window = { __TAURI__: {
    event: { listen: async () => {} },
    core: { invoke: async (command, { name, value }) => {
      assert.equal(command, 'atlas_call');
      if (name === 'migrationRead') return new Promise(() => {});
      assert.equal(name, 'windowAction');
      actions.push(value);
    } }
  } };
  window.top = window;
  vm.runInNewContext(fs.readFileSync(require.resolve('./bridge.js'), 'utf8'), {
    window, document, localStorage: { getItem: () => null }
  });
  assert.ok(classes.has('desktop-app'));
  for (const button of buttons) await button.onclick();
  assert.deepEqual(actions, ['minimize', 'toggleMaximize', 'close']);
});
