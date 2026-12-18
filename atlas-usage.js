'use strict';

// A day number represents a local calendar date, including across DST changes.
const AtlasUsage = (() => {
  const DAY = 86400000;
  function dayOf(timestamp) {
    const date = new Date(timestamp);
    return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY);
  }
  function asDate(day) {
    const utc = new Date(day * DAY);
    return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate(), 12);
  }

  const count = value => Number.isSafeInteger(value) && value > 0 ? value : 0;
  function combine(previous, current) {
    return {
      input: count(previous?.input) + count(current?.input),
      output: count(previous?.output) + count(current?.output),
      duration: count(previous?.duration) + count(current?.duration),
      code: Boolean(current?.code || previous?.code)
    };
  }

  // One event per saved user turn. No transcript, prompt, filename or search query is needed.
  function collect(chats, today = dayOf(Date.now())) {
    const turns = [];
    for (const chat of chats) {
      if (!Array.isArray(chat?.messages)) continue;
      let first = true;
      for (let i = 0; i < chat.messages.length; i++) {
        const sent = chat.messages[i];
        if (sent?.role !== 'user') continue;
        const start = first ? 'New chat' : 'Follow-up';
        first = false;
        if (!Number.isFinite(sent.ts) || sent.ts <= 0) continue;
        const day = dayOf(sent.ts);
        if (!Number.isFinite(day) || day > today) continue;
        const next = chat.messages[i + 1];
        const reply = next?.role === 'assistant' && next.kind !== 'model-switch' ? next : null;
        const usage = combine(null, reply?.usage);
        const image = reply?.kind === 'poem3-image';
        const search = Boolean(reply?.webSearch);
        const files = Boolean(sent.attachments?.length);
        const tools = [];
        if (image) tools.push('Image creation');
        if (search) tools.push('Web search');
        if (files) tools.push('Attachments');
        const model = image ? 'Image 1.1' : reply?.modelName || sent.sentModel || 'Unrecorded';
        const feature = tools[0] || (usage.code || sent.codeContinuation ? 'Code' : 'Chat');
        turns.push({
          day, id: chat.id, title: chat.title || 'Untitled chat', model: String(model).slice(0, 60),
          start, feature, tools, ...usage, tokens: usage.input + usage.output
        });
      }
    }
    return turns;
  }

  function summarize(turns, today = dayOf(Date.now())) {
    const daily = new Map(), chats = new Map();
    let input = 0, output = 0, measured = 0, longest = 0, peak = 0, tools = 0;
    for (const turn of turns) {
      if (!daily.has(turn.day)) daily.set(turn.day, { messages: 0, tokens: 0 });
      const day = daily.get(turn.day);
      day.messages++;
      day.tokens += turn.tokens;
      peak = Math.max(peak, day.tokens);
      if (!chats.has(turn.id)) chats.set(turn.id, { id: turn.id, title: turn.title, turns: [], tokens: 0, tools: 0 });
      const chat = chats.get(turn.id);
      chat.turns.push(turn);
      chat.tokens += turn.tokens;
      chat.tools += turn.tools.length;
      tools += turn.tools.length;
      input += turn.input;
      output += turn.output;
      if (turn.tokens) measured++;
      longest = Math.max(longest, turn.duration);
    }
    const days = [...daily.keys()].sort((a, b) => a - b);
    let streak = 0, best = 0;
    for (const [i, day] of days.entries()) {
      streak = day === days[i - 1] + 1 ? streak + 1 : 1;
      best = Math.max(best, streak);
    }
    return { messages: turns.length, tools, input, output, tokens: input + output, measured, longest, peak,
      daily, days, best, current: days.at(-1) >= today - 1 ? streak : 0,
      chats: [...chats.values()].sort((a, b) => b.turns.length - a.turns.length) };
  }

  function series(turns, end, length, group) {
    const start = end - length + 1, groups = new Map();
    for (const turn of turns) {
      if (turn.day < start || turn.day > end) continue;
      for (const name of group === 'tools' ? turn.tools : [turn[group]]) {
        if (!groups.has(name)) groups.set(name, { name, values: Array(length).fill(0), total: 0 });
        const row = groups.get(name);
        row.values[turn.day - start]++;
        row.total++;
      }
    }
    const rows = [...groups.values()].sort((a, b) => b.total - a.total);
    if (rows.length > 6) {
      const others = rows.splice(5);
      rows.push({ name: 'Other', total: others.reduce((n, row) => n + row.total, 0),
        values: Array.from({ length }, (_, i) => others.reduce((n, row) => n + row.values[i], 0)) });
    }
    return rows;
  }
  return { dayOf, asDate, collect, summarize, combine, series };
})();

if (typeof module !== 'undefined') module.exports = AtlasUsage;
