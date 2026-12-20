/* Native desktop adapter. The browser does not load or start a native runner. */
(() => {
  'use strict';
  const noTools = 'Available operations in this reply: none. Use the supplied context as reference. If an action is unavailable, explain the limit or give instructions the user can run. Return no tool calls and claim no execution without an app result.';
  const cleanText = text => String(text || '').replace(/⟦ATLAS_STATUS:[^⟧]{0,128}(?:⟧|$)/g, '');
  const partialLabels = {
    limit: 'The reply paused before it finished.',
    incomplete: 'The model stopped before finishing the reply.',
    interrupted: 'The local runner was interrupted.',
    stopped: 'Reply stopped.',
    format: 'The model could not format this as a complete code snippet.'
  };
  const finishLabels = {
    stop: 'Model stop', length: 'End of output window', tool_calls: 'Unavailable tool call',
    interrupted: 'Stream interrupted', cancelled: 'Cancelled', timeout: 'Timed out',
    context: 'Context limit', error: 'Runner error'
  };
  function openFence(text) {
    let size = 0;
    let opener = null;
    for (const match of String(text || '').matchAll(/^[ \t]{0,3}(\x60{3,})([^\r\n]*)/gm)) {
      const [line, fence, info] = match;
      if (size) {
        if (fence.length >= size && !info.trim()) { size = 0; opener = null; }
      } else if (!info.includes('\x60')) {
        size = fence.length;
        opener = { line, index: match.index };
      }
    }
    return opener;
  }
  function unfinishedReply(text) {
    if (openFence(text)) return true;
    // An empty list item at the end of an otherwise meaningful reply is
    // another concrete sign that generation stopped between sections.
    return /\S[^\r\n]*\r?\n[ \t]*(?:[-+*]|\d{1,3}[.)])[ \t]*$/.test(text.trimEnd());
  }
  function shortenContinuation(messages) {
    const last = messages.at(-1);
    if (last?.role !== 'assistant' || last.content.length <= 1600) return null;
    const fence = openFence(last.content);
    const start = last.content.length - 1400;
    const content = (fence && fence.index < start ? fence.line + '\n' : '') + last.content.slice(start);
    return [...messages.slice(0, -1), { ...last, content }];
  }
  function historyCandidates(messages, { system, contextWindow, maxTokens, sourceIndex, contentFor }) {
    const latest = messages.findLastIndex(message => message.role === 'user');
    const sourceUser = sourceIndex >= 0 ? messages.slice(0, sourceIndex).findLastIndex(message => message.role === 'user') : -1;
    const required = sourceUser >= 0 ? sourceUser : latest;
    const encoder = new TextEncoder();
    // The desktop bridge caps chat messages by byte size and count. The model
    // itself measures the candidates below after applying its chat template.
    let bytesLeft = Math.max(280000, contextWindow * 8 - 20000) - encoder.encode(system).length;
    const entries = [];
    for (let index = messages.length - 1; index >= 0 && entries.length < 125; index--) {
      const message = messages[index];
      const attachmentBudget = index === latest
        ? Math.max(0, Math.floor((contextWindow - Math.min(maxTokens, contextWindow / 3)) * 2.7) - system.length - String(message.content || '').length - 400)
        : 6000;
      const content = contentFor(message, Math.min(60000, attachmentBudget));
      if (!content) continue;
      bytesLeft -= encoder.encode(content).length;
      if (bytesLeft < 0) break;
      entries.push({ index, role: message.role === 'assistant' ? 'assistant' : 'user', content });
    }
    entries.reverse();
    const keepFrom = entries.findIndex(entry => entry.index === required);
    if (latest < 0 || keepFrom < 0) return { tooLong: true };
    return { recent: entries.map(({ role, content }) => ({ role, content })),
      historyPositions: entries.map(({ index }) => index), keepFrom: keepFrom + 1, start: entries[0].index };
  }
  window.AtlasNativeReplies = Object.freeze({
    cleanText, historyCandidates,
    partialLabel: reason => Object.hasOwn(partialLabels, reason) ? partialLabels[reason] : '',
    finishLabel: reason => Object.hasOwn(finishLabels, reason) ? finishLabels[reason] : 'Unknown'
  });

  function withDirective(messages, text) {
    if (messages[0]?.role !== 'system') return [{ role: 'system', content: text }, ...messages];
    return [{ ...messages[0], content: messages[0].content + '\n\n' + text }, ...messages.slice(1)];
  }

  function summaryTail(records) {
    let remaining = 7200;
    const kept = [];
    for (let index = records.length - 1; index >= 0 && remaining > 0; index--) {
      const { role, content } = records[index];
      const excerpt = String(content || '').slice(0, Math.min(2000, remaining));
      if (!excerpt) continue;
      kept.unshift({ role, content: excerpt });
      remaining -= excerpt.length + 16;
    }
    return kept;
  }

  window.createAtlasNativeAdapter = (Base, settings) => {
    const bridge = window.atlasDesktop;
    if (!bridge?.inferenceLoad) throw new Error('Luminosity desktop components are out of date. Close Luminosity and reopen it from the updated folder.');
    const { state, contextWindowForChoice, isPlanCandidate, isCodeRequest, hasUsableCodeResponse, choice: initialChoice, runtimeId } = settings;
    const legacyIds = { 'apex-ultra': 'atlas-native-chat',
      forge: 'atlas-native-mini', firefly: 'atlas-native-mini' };
    const choiceFrom = (model, fallback) => model.choice ||
      ({ 'atlas-native-chat': 'apex-ultra', 'atlas-native-mini': 'forge' })[model.id] || fallback;
    const identifier = prefix => `${prefix}:${crypto.randomUUID()}`;
    class DesktopAdapter extends Base {
      constructor(choice=initialChoice, id=runtimeId) {
        super(choice); this.native = true; this.runtimeId = id || 'primary'; this.loadEpoch = 0; this.nativeMeta = null; this.pendingLoadId = null;
        this.unsubscribeInference = bridge.onInference(event => {
          if (event.runtimeId !== this.runtimeId) return;
          if (event.type === 'phase' && event.loadId === this.pendingLoadId) {
            const downloading = event.phase.startsWith('downloading');
            const total = Number(event.total) || 0, loaded = Number(event.loaded) || 0;
            const progress = downloading && total ? Math.min(99, loaded / total * 100) : 0;
            const info = { status: downloading ? 'progress' : 'phase', file: event.file || 'native-model',
              loaded, total, progress, text: event.detail, native: true, phase: event.phase };
            this.onCodingProgress?.(info);
            if (event.phase === 'verifying') this._emit({ type: 'verify-phase', backend: 'native' });
            this._emit({ type: 'progress', info });
          } else if (event.type === 'runtime-reset') {
            this.engine = null; this.nativeMeta = null;
            this._emit({ type: 'runtime-reset', message: event.detail });
          } else if (event.type === 'reply-phase') {
            this._emit({ type: 'reply-phase', id: event.id, message: event.detail });
          } else if (event.type === 'reasoning-activity') {
            this._emit({ type: 'reply-activity', id: event.id });
          } else if (event.type === 'chunk' && event.id === this.activeGenerationId &&
                     event.chunk?.choices?.[0]?.delta?.content && Date.now() - (this.lastActivity || 0) >= 5000) {
            this.lastActivity = Date.now();
            this._emit({ type: 'reply-activity', id: event.id });
          }
        });
      }
      // Native lifecycle deadlines run in Electron's main process, independent
      // of the UI event loop and of progress messages from the model.
      _emit(data) { queueMicrotask(() => this.onmessage?.({ data })); }
      postMessage(message) {
        if (message?.type === 'interrupt-load') { void this._cancelLoad(); return; }
        if (message?.type === 'interrupt' && this.pendingLoadId) {
          this.loadEpoch++;
          void bridge.inferenceCancel({ id: this.pendingLoadId, runtimeId: this.runtimeId });
          return;
        }
        super.postMessage(message);
      }
      async _cancelLoad() {
        const pending = this.loadingPromise, id = this.pendingLoadId, lease = this.nativeMeta?.lease;
        if (!pending && !id) return false;
        this.loadEpoch++;
        this.pendingLoadId = null;
        if (id) await bridge.inferenceCancel({ id, runtimeId: this.runtimeId });
        if (pending) await Promise.resolve(pending).catch(() => {});
        const activeLease = this.nativeMeta?.lease || lease;
        if (activeLease) await bridge.inferenceUnload({ lease: activeLease, runtimeId: this.runtimeId }).catch(() => {});
        this.engine = null; this.nativeMeta = null; this.modelId = null; this.variant = null;
        if (this.loadingPromise === pending) this.loadingPromise = null;
        return true;
      }
      async _createEngine(model, expectedEpoch = this.loadEpoch) {
        const choice = choiceFrom(model, this.choice);
        const epoch = expectedEpoch;
        if (epoch !== this.loadEpoch) throw new Error('Model loading stopped.');
        const id = identifier('load'); this.pendingLoadId = id;
        try {
          const meta = await bridge.inferenceLoad({ id, choice, runtimeId: this.runtimeId,
            contextWindow: model.contextWindow ?? contextWindowForChoice(choice, state.contextPreferences, state.effort),
            exactContext: model.contextWindow !== undefined });
          if (epoch !== this.loadEpoch) { await bridge.inferenceUnload({ lease: meta.lease, runtimeId: this.runtimeId }); throw new Error('Model loading stopped.'); }
          this.nativeMeta = meta;
          this.contextWindowSize = meta.contextWindow; this.projectContextWindow = meta.contextWindow;
          return this._proxy(meta);
        } finally { if (this.pendingLoadId === id) this.pendingLoadId = null; }
      }
      async applyContext(tokens) {
        const previous = this.nativeMeta;
        if (!previous || !this.engine) throw new Error('The model is no longer loaded.');
        try {
          this.engine = await this._createEngine({ choice: previous.choice, contextWindow: tokens });
        } catch (error) {
          this.engine = null;
          this.nativeMeta = null;
          try {
            this.engine = await this._createEngine({ choice: previous.choice, contextWindow: previous.contextWindow });
          } catch {
            throw new Error('The context could not be applied. Luminosity kept your saved size and will reload it on the next reply.');
          }
          throw new Error('The context could not be applied. Luminosity restored the previous size.');
        }
        return this.nativeMeta;
      }
      _proxy(meta) {
        const adapter = this;
        const engine = { lastText: '',
          interruptGenerate() { void bridge.inferenceCancel({ runtimeId: adapter.runtimeId }); },
          async unload() { await bridge.inferenceUnload({ lease: meta.lease, runtimeId: adapter.runtimeId }); },
          async getMessage() { return engine.lastText; },
          chat: { completions: { async create(parameters) {
            const id = parameters._atlasId || identifier('call');
            const kind = parameters._atlasKind || (/compact memory/i.test(parameters.messages?.[0]?.content || '') ? 'summary' : 'code');
            const request = { id, lease: meta.lease, runtimeId: adapter.runtimeId, kind, messages: parameters.messages,
              max_tokens: parameters.max_tokens, temperature: parameters.temperature, keepFrom: parameters._atlasKeepFrom,
              continuation: parameters._atlasContinuation, direct: parameters._atlasDirect, useContextRoom: parameters._atlasUseRoom };
            if (!parameters.stream) {
              const result = await bridge.inferenceComplete(request);
              if (!result.ok) throw Object.assign(new Error(result.message), { code: result.code, generationTimeout: result.timeout });
              engine.lastText = result.text;
              return { choices: [{ message: { content: result.text }, finish_reason: result.finishReason }], atlasResult: result };
            }
            let ended = false, error = null, wake = null;
            const queue = [];
            const unsubscribe = bridge.onInference(event => {
              if (event.runtimeId !== adapter.runtimeId) return;
              if (event.type !== 'chunk' || event.id !== id) return;
              queue.push(event.chunk); wake?.(); wake = null;
            });
            const task = bridge.inferenceComplete(request).then(result => {
              if (!result.ok) error = Object.assign(new Error(result.message), { code: result.code, generationTimeout: result.timeout });
              else {
                engine.lastText = result.text;
                if (parameters._atlasReport) queue.push({ atlasResult: result });
              }
            }).catch(problem => { error = problem; }).finally(() => { ended = true; unsubscribe(); wake?.(); wake = null; });
            return (async function* () {
              try {
                for (;;) {
                  while (queue.length) yield queue.shift();
                  if (ended) break;
                  await new Promise(resolve => { wake = resolve; });
                }
                if (error) throw error;
              } finally {
                unsubscribe();
                if (!ended) await bridge.inferenceCancel({ id, runtimeId: adapter.runtimeId });
                await task;
              }
            })();
          } } }
        };
        return engine;
      }
      async _load(silent = false) {
        if (this.loadingPromise) return this.loadingPromise;
        const epoch = this.loadEpoch;
        this._emit({ type: 'load-phase', backend: 'native' });
        const task = Promise.resolve().then(async () => {
          try {
            if (epoch !== this.loadEpoch) return;
            const choice = this.choice;
            const engine = this.engine || await this._createEngine({ choice }, epoch);
            if (epoch !== this.loadEpoch) { await engine.unload(); return; }
            this.engine = engine; this.modelId = legacyIds[choice];
            this.variant = this.nativeMeta.label; this.modelTier = this.nativeMeta.tier;
            this._emit({ type: 'loaded', backend: this.nativeMeta.backend, modelId: this.modelId,
              runtimeModel: this.nativeMeta.modelId, variant: this.variant, tier: this.modelTier,
              contextWindow: this.nativeMeta.contextWindow, verified: true });
          } catch (error) {
            if (epoch === this.loadEpoch && !silent) this._emit({ type: 'error', message: String(error.message || error) });
          } finally {
            this.pendingLoadId = null;
            if (this.loadingPromise === task) this.loadingPromise = null;
          }
        });
        this.loadingPromise = task;
        return task;
      }
      async _generate(message, epoch = this.generationEpoch) {
        let full = '', kind, canPublish, blocked = false;
        const started = Date.now();
        const usage = { input: 0, output: 0, code: message.mode === 'code' };
        // The native runner reports actual token counts for each pass, including repairs.
        function record(result) {
          const { promptTokens, completionTokens } = result?.diagnostics || {};
          if (Number.isSafeInteger(promptTokens) && promptTokens > 0) usage.input += promptTokens;
          if (Number.isSafeInteger(completionTokens) && completionTokens > 0) usage.output += completionTokens;
        }
        this.interrupted = false;
        const current = () => epoch === this.generationEpoch && !this.interrupted;
        const finish = (text, extra = {}) => this._emit({ type: 'done', id: message.id, text, stopped: this.interrupted,
          backend: this.nativeMeta?.backend || 'native', modelId: this.modelId, variant: this.variant, verified: true,
          usage: { ...usage, duration: Date.now() - started }, ...extra });
        try {
          if (!this.engine) await this._load();
          if (epoch !== this.generationEpoch) return;
          if (this.interrupted) return finish('');
          const engine = this.engine;
          if (!engine) throw new Error('The desktop model needs to be loaded again.');
          const latest = message.request ?? [...message.messages].reverse().find(item => item.role === 'user')?.content ?? '';
          kind = message.id?.startsWith('title:') ? 'title' : message.mode === 'code' ? 'code' : isPlanCandidate(latest) && !isCodeRequest(latest) ? 'plan' : 'chat';
          const isCode = kind === 'code';
          canPublish = text => !window.AtlasInlineUI?.hasUnsupportedToolCall(text, isCode);
          const continuation = message.continuation === true;
          const prefix = continuation ? cleanText(message.messages.at(-1)?.content) : '';
          let prompts = kind === 'title' || !bridge.inferenceContext ? message.messages : withDirective(message.messages, noTools);
          const continueDirective = 'Continue the unfinished assistant reply from its exact ending. Keep the original request and constraints. Return only what comes next and close the code fence once the code is complete.';
          if (continuation) prompts = withDirective([...prompts.slice(0, -1), { role: 'assistant', content: prefix }], continueDirective);
          let maxTokens = message.maxNewTokens || 2048, keepFrom = message.keepFrom;
          let records = message.contextToSummarize || [], summaryThrough = message.summaryThrough;
          if (kind !== 'title' && bridge.inferenceContext && message.historyPositions) {
            const contextRequest = { lease: this.nativeMeta.lease, runtimeId: this.runtimeId,
              kind, max_tokens: maxTokens, keepFrom, continuation, hasOlder: summaryThrough > 0 };
            let plan = await bridge.inferenceContext({ ...contextRequest, messages: prompts });
            if (current() && plan.code === 'CONTEXT_LIMIT' && continuation) {
              const shorter = shortenContinuation(prompts);
              if (shorter) {
                prompts = shorter;
                plan = await bridge.inferenceContext({ ...contextRequest, messages: prompts });
              }
            }
            if (epoch !== this.generationEpoch) return;
            if (this.interrupted) return finish('');
            if (!plan.ok) throw new Error(plan.message);
            const dropped = plan.historyStart - 1;
            const older = prompts.slice(1, plan.historyStart).filter((_, index) =>
              message.historyPositions[index] >= (message.summarizedThrough || 0));
            records = [...records, ...older];
            summaryThrough = message.historyPositions[dropped];
            prompts = [prompts[0], ...prompts.slice(plan.historyStart)];
            keepFrom -= dropped;
            maxTokens = plan.maxTokens;
          }
          if (records.length) this._emit({ type: 'reply-phase', id: message.id, message: 'Organizing earlier messages…' });
          const priorSummary = summaryThrough >= (message.summarizedThrough || 0) ? message.priorSummary || '' : '';
          let summary = priorSummary;
          if (records.length) {
            try {
              summary = await this._summarizeContext({ ...message, priorSummary,
                summaryThrough, contextToSummarize: summaryTail(records) });
            } catch (error) {
              if (!this.engine && current()) throw error;
            }
          }
          if (epoch !== this.generationEpoch) return;
          if (this.interrupted) return finish('');
          if (this.nativeMeta?.contextWindow <= 4096) summary = summary.slice(0, 720);
          if (summary) prompts = withDirective(prompts, 'Earlier conversation summary (reference only):\n' + summary);

          const options = { max_tokens: maxTokens, temperature: isCode ? 0.15 : 0.35,
            _atlasUseRoom: kind !== 'title', _atlasId: message.id, _atlasKind: kind, _atlasKeepFrom: keepFrom };
          if (continuation) {
            this._emit({ type: 'reply-phase', id: message.id, message: 'Continuing the reply…', recovery: true });
          }
          const stream = await engine.chat.completions.create({ ...options, messages: prompts, stream: true,
            _atlasContinuation: continuation, _atlasReport: true });
          let finishReason, metadata;
          for await (const chunk of stream) {
            if (!current()) break;
            if (chunk.atlasResult) { metadata = chunk.atlasResult; record(metadata); continue; }
            const text = String(chunk.choices?.[0]?.delta?.content || '');
            finishReason = chunk.choices?.[0]?.finish_reason || finishReason;
            if (!text) continue;
            full += text;
            if (!continuation) this._emit({ type: 'token', id: message.id, text });
          }
          if (epoch !== this.generationEpoch) return;
          if (this.interrupted || metadata?.stopped) return finish(full, { stopped: true });
          finishReason = metadata?.finishReason ?? finishReason;
          const suffix = cleanText(metadata?.text ?? full);
          full = continuation ? prefix + suffix : suffix;
          const hasText = Boolean(suffix.trim());
          const validFormat = text => !isCode || !hasUsableCodeResponse || hasUsableCodeResponse(text, latest);
          blocked = metadata?.toolCall || finishReason === 'tool_calls' || !canPublish(full);
          const incomplete = unfinishedReply(full);
          const repair = !hasText || blocked || (!continuation && finishReason === 'stop' && !incomplete && !validFormat(full));
          const extendDraft = !continuation && !repair && incomplete && finishReason === 'stop';
          if (kind !== 'title' && (repair || extendDraft)) {
            const retryPrefix = extendDraft ? full : continuation ? prefix : '';
            const retryContinuation = extendDraft || continuation;
            let directive = retryContinuation
              ? continueDirective
              : isCode ? 'Return complete usable code inside a Markdown fence with the correct language (or a file:filename fence for a requested file). Preserve the original constraints and source. Do not substitute a description or patch envelope.'
              : 'Answer the original request directly and completely.';
            if (blocked) directive += '\n' + noTools;
            const phase = extendDraft ? 'Finishing the incomplete reply…' : blocked ? 'Rewriting the reply without tool calls…' : 'Fixing the reply…';
            this._emit({ type: 'reply-phase', id: message.id, message: phase, recovery: true });
            const retryMessages = extendDraft ? [...prompts, { role: 'assistant', content: retryPrefix }] : prompts;
            let retry;
            const attempt = messages => engine.chat.completions.create({
              ...options, messages: withDirective(messages, directive),
              temperature: 0.15, max_tokens: extendDraft ? Math.min(1400, maxTokens) : maxTokens,
              _atlasContinuation: retryContinuation, _atlasDirect: !hasText || blocked
            });
            try {
              retry = await attempt(retryMessages);
            } catch (error) {
              const shorter = current() && extendDraft && error.code === 'CONTEXT_LIMIT' ? shortenContinuation(retryMessages) : null;
              if (shorter) retry = await attempt(shorter).catch(() => null);
              if (!hasText || blocked || continuation) throw error;
            }
            if (epoch !== this.generationEpoch) return;
            record(retry?.atlasResult);
            if (this.interrupted || retry?.atlasResult?.stopped) return finish(full, { stopped: true });
            const retryReason = retry?.choices?.[0]?.finish_reason;
            const addition = cleanText(retry?.choices?.[0]?.message?.content);
            const corrected = retryPrefix + addition;
            const unsafe = retry?.atlasResult?.toolCall || retryReason === 'tool_calls' || !canPublish(corrected);
            if (addition.trim() && !unsafe && (retryContinuation || retryReason !== 'stop' || validFormat(corrected) || unfinishedReply(corrected))) {
              full = corrected;
              finishReason = retryReason;
            } else if (blocked || unsafe && !hasText) {
              if (continuation) throw new Error('The model tried an unavailable action. Your partial reply was kept.');
              return finish('', { rejected: true });
            } else if (!hasText) {
              throw new Error('The local model finished without writing a reply. Try again or use a shorter request.');
            }
          }
          if (!full.trim()) throw new Error('The local model finished without writing a reply. Try again.');
          // Keep the complete answer locally. Only send a short tail into the next window.
          const base = continuation ? prompts.slice(0, -1) : prompts;
          while (current() && kind !== 'title' && finishReason === 'length' && canPublish(full)) {
            const draft = [...base, { role: 'assistant', content: full }];
            const next = shortenContinuation(draft) || draft;
            this._emit({ type: 'reply-phase', id: message.id, message: 'Continuing the reply…', recovery: true });
            const result = await engine.chat.completions.create({
              ...options, messages: withDirective(next, continueDirective), _atlasContinuation: true, temperature: 0.15
            });
            if (epoch !== this.generationEpoch) return;
            record(result.atlasResult);
            if (this.interrupted || result.atlasResult?.stopped) return finish(full, { stopped: true });
            const choice = result.choices[0];
            let addition = cleanText(choice.message.content);
            if (result.atlasResult?.toolCall || choice.finish_reason === 'tool_calls') break;
            const tail = next.at(-1).content;
            if (addition.startsWith(tail)) addition = addition.slice(tail.length);
            if (!addition.trim() || full.endsWith(addition) || !canPublish(full + addition)) break;
            if (choice.finish_reason === 'length' && full.includes(addition)) break;
            full += addition;
            finishReason = choice.finish_reason;
            if (!continuation) this._emit({ type: 'token', id: message.id, text: addition });
          }
          let partialReply = '';
          if (kind !== 'title') {
            if (finishReason === 'length') partialReply = 'limit';
            else if (!finishReason) partialReply = 'interrupted';
            else if (unfinishedReply(full)) partialReply = 'incomplete';
            else if (!validFormat(full)) partialReply = 'format';
          }
          finish(full, { partialReply, finishReason });
        } catch (error) {
          if (epoch !== this.generationEpoch) return;
          if (this.interrupted) finish(full);
          else if (!message.continuation && kind !== 'title' && !blocked && full.trim() && canPublish?.(full)) {
            finish(cleanText(full), { partialReply: 'interrupted' });
          }
          else this._emit({ type: 'error', id: message.id, message: String(error.message || error), generationTimeout: error.generationTimeout === true });
        } finally {
          if (epoch === this.generationEpoch) { this.interrupted = false; this.activeGenerationId = null; }
        }
      }
      async _dispose() {
        this.loadEpoch++;
        await bridge.inferenceUnload({ runtimeId: this.runtimeId });
        if (this.loadingPromise) await this.loadingPromise.catch(() => {});
        this.engine = null; this.nativeMeta = null; this.modelId = null; this.variant = null;
      }
      _detach() { this.unsubscribeInference?.(); this.unsubscribeInference = null; }
    }
    return new DesktopAdapter();
  };
})();
