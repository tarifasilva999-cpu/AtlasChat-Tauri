'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const page of ['Atlas-CHAT.html', 'index.html']) {
  test(page + ' builds a standard-context visual prompt for both desktop models', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', page), 'utf8');
    const build = html.slice(html.indexOf('  function buildMessages('), html.indexOf('  function titleFallback('));
    const user = { role: 'user', content: 'Deposit $500 a week for 6 weeks. Make it a visual.' };
    for (const modelChoice of ['forge', 'apex-ultra']) {
      const messages = vm.runInNewContext(build + '\nbuildMessages(context, chat)', {
        context: { recent: [user] }, chat: { messages: [user], memory: [] },
        state: { modelChoice, effort: 'medium', globalMemory: [] },
        modelChoiceNames: { forge: 'Echo 3', 'apex-ultra': 'Chord 3' },
        EFFORT_GUIDANCE: { medium: 'Medium' },
        isCodeRequest: () => false, isFileRequest: () => false, isPlanCandidate: () => false,
        taskInstruction: () => 'Answer the question.',
        window: { AtlasModelInstructions: { forChoice: choice => choice }, AtlasInlineUI: { instructions: 'Visual instructions' } }
      });
      assert.equal(messages[0].role, 'system');
      assert.match(messages[0].content, /Visual instructions/);
      assert.equal(messages.at(-1).content, user.content);
    }
  });
}
