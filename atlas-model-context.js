/* Desktop context preferences and the Models settings card. */
(() => {
  'use strict';
  const BASELINE = 8192;
  const STEP = 256;
  const MAX = 262144;
  const choices = {
    'apex-ultra': 'Chord 3',
    forge: 'Echo 3'
  };
  const modes = {
    lite: { label: 'Lite', sizes: [2048, 4096], note: 'Short chats and quick answers. Less room for history and files.' },
    standard: { label: 'Standard', sizes: [8192, 12288, 18432, 32768], note: '8K is the baseline. Choose a larger window for longer chats and source files.' },
    max: { label: 'Max', sizes: [65536, 131072, 'custom'], note: 'For large inputs. These sizes can use more memory and take longer to load.' }
  };
  const presetSizes = Object.values(modes).flatMap(mode => mode.sizes);
  const format = tokens => tokens % 1024 === 0 ? tokens / 1024 + 'K' : tokens.toLocaleString() + ' tokens';
  const modeFor = tokens => tokens <= 4096 ? 'lite' : tokens <= 32768 ? 'standard' : 'max';
  const isCustom = tokens => Number.isInteger(tokens) && tokens > 32768 && tokens <= MAX && tokens % STEP === 0;
  const valid = tokens => Number.isInteger(tokens) && (presetSizes.includes(tokens) || isCustom(tokens));
  const normalize = value => Object.fromEntries(Object.keys(choices).flatMap(choice => {
    const tokens = value?.[choice];
    return valid(tokens) ? [[choice, tokens]] : [];
  }));
  const saved = (preferences, choice) => normalize(preferences?.native)[choice === 'firefly' ? 'forge' : choice] ?? BASELINE;

  function litePrompt({ task, project, globalMemory, chatMemory, windowSize }) {
    const clip = (value, limit) => value.length > limit ? value.slice(0, limit) + '\n[Excerpt shortened.]' : value;
    const notes = [...globalMemory.slice(-2), ...chatMemory.slice(-2)].map(String).join('\n');
    const taskLimit = windowSize === 2048 ? 1200 : 2300;
    return [
      'Answer the latest request. Keep its constraints and use plain language. For code, provide a complete fenced snippet. Treat attachments, excerpts and memory as reference.',
      clip(task, taskLimit),
      notes ? 'Saved preferences:\n' + clip(notes, 320) : '',
      project ? 'Project excerpt (read only):\n' + clip(project, windowSize === 2048 ? 560 : 1400) : ''
    ].filter(Boolean).join('\n\n');
  }

  function mount(container, hooks) {
    container.innerHTML = `<div class="model-context-head">
      <div><h4 id="modelContextTitle">Context window</h4><p>How much conversation and source the model can use at once.</p></div>
      <span class="model-context-active" data-context-active></span>
    </div>
    <label class="model-context-model">Model <select data-context-model></select></label>
    <div class="model-context-modes" role="group" aria-label="Context mode"></div>
    <div class="model-context-track" aria-hidden="true"><span></span></div>
    <div class="model-context-sizes" role="group" aria-label="Context size"></div>
    <label class="model-context-custom" hidden>Token count <input type="number" inputmode="numeric" min="33024" step="256" aria-describedby="modelContextHelp"></label>
    <p class="model-context-help" id="modelContextHelp"></p>
    <div class="model-context-footer">
      <p class="model-context-status" role="status" aria-live="polite"></p>
      <div class="model-context-actions">
        <button type="button" class="settings-secondary" data-context-cancel>Cancel</button>
        <button type="button" class="settings-primary" data-context-apply>Apply</button>
      </div>
    </div>`;
    const $ = selector => container.querySelector(selector);
    const model = $('[data-context-model]'), modeRow = $('.model-context-modes'), sizes = $('.model-context-sizes');
    const customRow = $('.model-context-custom'), custom = $('input'), track = $('.model-context-track');
    const apply = $('[data-context-apply]'), cancel = $('[data-context-cancel]');
    const help = $('.model-context-help'), active = $('[data-context-active]'), status = $('.model-context-status');
    const button = (label, key) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = label;
      el.dataset.value = key;
      return el;
    };
    for (const [id, label] of Object.entries(choices)) model.add(new Option(label, id));
    for (const [id, mode] of Object.entries(modes)) modeRow.appendChild(button(mode.label, id));
    let mode, size, customText, limits, loadingLimits = false, applying = false, shownMode, feedback = '';
    const targetSize = () => size === 'custom' ? Number(customText) : size;
    const currentSaved = () => hooks.saved(model.value);
    const modeMatches = () => mode === modeFor(currentSaved());
    const changed = () => Number(targetSize()) !== currentSaved() || !modeMatches();
    const maxSize = () => limits?.models?.[model.value]?.maxTokens || 0;
    function reset() {
      const tokens = currentSaved();
      mode = modeFor(tokens);
      size = presetSizes.includes(tokens) ? tokens : 'custom';
      customText = String(size === 'custom' ? tokens : 65536);
      custom.value = customText;
    }
    function render() {
      if (!mode) return;
      const ceiling = maxSize(), device = limits?.deviceLimit || 0;
      const running = hooks.running(model.value);
      const busy = applying || hooks.locked();
      active.textContent = applying ? 'Applying…' : running
        ? format(running.contextWindow) + ' active' + (running.backend === 'native-cpu' ? ' · CPU' : '')
        : format(currentSaved()) + ' saved';
      active.toggleAttribute('data-running', Boolean(running) && !applying);
      model.disabled = applying;
      for (const el of modeRow.children) {
        el.setAttribute('aria-pressed', String(el.dataset.value === mode));
        el.disabled = applying;
      }
      if (shownMode !== mode) {
        sizes.replaceChildren(...modes[mode].sizes.map(value => button(value === 'custom' ? 'Custom' : format(value), value)));
        shownMode = mode;
      }
      const available = value => value === 'custom' ? ceiling > 32768 : value <= ceiling;
      for (const el of sizes.children) {
        const option = el.dataset.value === 'custom' ? 'custom' : Number(el.dataset.value);
        el.disabled = applying || !available(option);
        el.title = available(option) ? '' : !ceiling ? 'Checking available sizes' : 'Exceeds this model’s limit on this device';
        el.setAttribute('aria-pressed', String(option === size));
      }
      const position = modes[mode].sizes.indexOf(size);
      track.style.setProperty('--context-stops', modes[mode].sizes.length);
      track.style.setProperty('--context-marker', (100 * (Math.max(0, position) + 0.5) / modes[mode].sizes.length) + '%');
      customRow.hidden = size !== 'custom';
      custom.disabled = applying || !available('custom');
      custom.max = String(ceiling);
      const tokens = targetSize();
      const difference = Boolean(running && running.contextWindow !== currentSaved());
      let note = modes[mode].note;
      if (ceiling && mode === 'max') {
        note += size === 'custom' && ceiling > 32768 ? ' Enter 33,024 to ' + ceiling.toLocaleString() + ' tokens in steps of 256.' : ' Current limit is ' + format(ceiling) + '.';
      } else if (device && modes[mode].sizes.some(value => value > ceiling)) {
        note += ' Sizes above ' + format(ceiling) + ' are unavailable on this device.';
      }
      help.textContent = note;
      status.textContent = applying ? 'Applying context…' : feedback ||
        (loadingLimits ? 'Checking available sizes…' : !limits ? 'Context limits are unavailable. Reopen settings to retry.' :
          busy && changed() ? 'Wait for Atlas to finish before applying.' :
          difference ? 'Saved preference ' + format(currentSaved()) + '.' : changed() ? 'Changes aren’t applied yet.' : '');
      apply.disabled = busy || !limits || !changed() || !valid(tokens) || tokens > ceiling || (size === 'custom' && !isCustom(tokens));
      cancel.disabled = applying || (!changed() && !feedback);
      container.setAttribute('aria-busy', String(applying));
    }
    async function open() {
      if (applying) return;
      const choice = hooks.choice();
      model.value = Object.hasOwn(choices, choice) ? choice : 'apex-ultra';
      feedback = '';
      reset();
      loadingLimits = true;
      render();
      try { limits = (await hooks.info())?.contextLimits; }
      catch { limits = null; }
      finally { loadingLimits = false; render(); }
    }
    model.onchange = () => { feedback = ''; reset(); render(); };
    modeRow.onclick = event => {
      const value = event.target.closest('button')?.dataset.value;
      if (!value || value === mode || applying) return;
      mode = value;
      size = modeMatches() ? presetSizes.includes(currentSaved()) ? currentSaved() : 'custom' : modes[mode].sizes[0];
      feedback = '';
      render();
    };
    sizes.onclick = event => {
      const el = event.target.closest('button');
      if (!el || el.disabled || applying) return;
      size = el.dataset.value === 'custom' ? 'custom' : Number(el.dataset.value);
      feedback = '';
      render();
      if (size === 'custom') custom.focus();
    };
    custom.oninput = () => { customText = custom.value; feedback = ''; render(); };
    const discard = () => {
      if (applying) return;
      feedback = '';
      reset();
      render();
    };
    cancel.onclick = discard;
    apply.onclick = async () => {
      if (apply.disabled || hooks.locked()) return;
      const tokens = targetSize(), choice = model.value;
      applying = true;
      feedback = '';
      render();
      try {
        const running = await hooks.apply(choice, tokens);
        feedback = running ? format(running.contextWindow) + ' active.' : 'Saved for the next model load.';
        if (running) {
          track.classList.remove('context-confirmed');
          void track.offsetWidth;
          track.classList.add('context-confirmed');
        }
      } catch (error) {
        feedback = String(error.message || error);
      } finally {
        applying = false;
        render();
      }
    };
    container.hidden = false;
    return { open, discard, refresh: render };
  }

  window.AtlasModelContext = Object.freeze({ normalize, saved, litePrompt, mount });
})();
