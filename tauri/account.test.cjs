'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { dayOf, asDate, collect, summarize, series, combine } = require('../atlas-usage.js');

const at = (day, hour = 12) => new Date(2026, 2, day, hour).getTime();
const today = dayOf(at(10));
const send = (day, fields) => ({ role: 'user', ts: at(day), ...fields });
const answer = fields => ({ role: 'assistant', ...fields });

test('calendar days are local and streaks span the DST boundary', () => {
  assert.equal(dayOf(at(9, 0)) - dayOf(at(8, 0)), 1);
  assert.equal(asDate(dayOf(at(8, 23))).getDate(), 8);
  const turns = collect([{ messages: [1, 2, 5, 7, 8, 8, 9, 11].map(d => send(d)) }], today);
  const stats = summarize(turns, today);
  assert.equal(stats.messages, 7);
  assert.equal(stats.daily.size, 6);
  assert.equal(stats.current, 3);
  assert.equal(stats.best, 3);
  assert.equal(summarize(turns, today + 1).current, 0);
  assert.equal(summarize([], today).current, 0);
});

test('uses saved metadata without consulting message bodies or inflating counts with model switches', () => {
  const hidden = { role: 'user', ts: at(8), get content() { throw Error('Read private message'); } };
  const turns = collect([{ id: 'a', title: 'Test', messages: [
    hidden, answer({ modelName: 'Echo 3', usage: { input: 90, output: 10, duration: 3200 } }),
    answer({ kind: 'model-switch' }), send(9, { attachments: [{}] }),
    answer({ modelName: 'Chord 3', webSearch: {}, usage: { input: 10, output: 5 } }),
    send(9), answer({ kind: 'poem3-image' })
  ] }, { id: 'b', messages: [send(6), answer(), send(10, { sentModel: 'Echo 3' })] }], today);
  const stats = summarize(turns, today);
  assert.equal(stats.messages, 5);
  assert.equal(stats.tokens, 115);
  assert.equal(stats.peak, 100);
  assert.equal(stats.longest, 3200);
  assert.equal(stats.measured, 2);
  assert.equal(stats.tools, 3);
  assert.equal(stats.chats[0].turns.length, 3);
  assert.equal(turns[2].model, 'Image 1.1');
  assert.equal(turns[4].model, 'Echo 3');
  assert.deepEqual(series(turns, today, 2, 'feature').map(r => r.name), ['Web search', 'Image creation', 'Chat']);
  assert.equal(series(turns, today, 2, 'tools').length, 3);
  assert.deepEqual(series(turns, today, 2, 'start')[0].values, [2, 1]);
  assert.equal(series(turns, today - 2, 1, 'model')[0].name, 'Echo 3');
  assert.deepEqual(series(turns, today - 5, 30, 'model'), []);
});

test('legacy, invalid and incomplete metadata never produces invented token counts', () => {
  const turns = collect([{messages:[null, {}, send(10), answer({usage:{input:-2, output:'300'}}),
    {role:'user', ts:0}, {role:'user', ts:NaN}]}],today);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].model, 'Unrecorded');
  assert.equal(summarize(turns, today).measured, 0);
  assert.deepEqual(combine({input:100, output:20, duration:600, code:true}, {input:125,output:3,duration:110}),
    {input:225, output:23, duration:710, code:true});
});

test('both staged entry points contain the account controls and current desktop version', () => {
  const root = path.resolve(__dirname, '..'), version = require('../src-tauri/tauri.conf.json').version;
  for (const page of ['Atlas-CHAT.html', 'index.html']) {
    const html = fs.readFileSync(path.join(root, 'frontend-dist', page), 'utf8');
    assert.ok(html.includes('<meta name="atlas-version" content="' + version + '"'));
    for (const id of ['accountBtn','accountCompact','helpModal','infoModal','settingsModal']) {
      assert.equal(html.split('id="' + id + '"').length, 2);
    }
    assert.ok(html.includes('window.AtlasAccount.mount('));
    assert.ok(html.includes('openSettings($("#settingsTabAppearance"))'));
    for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(script, { filename: page });
    for (const file of ['atlas-account.js','atlas-usage.js','atlas-activity.js','atlas-account.css']) {
      assert.ok(html.includes('./' + file));
      assert.equal(fs.readFileSync(path.join(root, 'frontend-dist', file),'utf8'), fs.readFileSync(path.join(root, file),'utf8'));
    }
  }
});
