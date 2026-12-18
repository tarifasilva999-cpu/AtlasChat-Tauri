'use strict';

window.AtlasActivity = (() => {
  const { icon, renderAvatar } = window.AtlasAccount;
  const { collect, summarize, dayOf, asDate, series } = AtlasUsage;
  const PROFILE_KEY = 'atlas.local-profile.v1';
  const fmt = new Intl.NumberFormat();
  const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
  const dateLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  const fullDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const date = (day, year = false) => (year ? fullDate : dateLabel).format(asDate(day));
  const html = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const percent = (n, total) => n && n / total < .001 ? '<0.1%' : +(100 * n / (total || 1)).toFixed(1) + '%';
  const duration = ms => {
    if (!ms) return '—';
    const seconds = Math.max(1, Math.round(ms / 1000));
    if (seconds < 60) return seconds + 's';
    if (seconds < 3600) return Math.floor(seconds / 60) + 'm ' + seconds % 60 + 's';
    return Math.floor(seconds / 3600) + 'h ' + Math.floor(seconds / 60) % 60 + 'm';
  };
  const days = n => n + (n === 1 ? ' day' : ' days');
  const number = n => compact.format(n);
  const stat = (caption, value) => `<div><dt>${caption}</dt><dd>${html(value)}</dd></div>`;
  const empty = label => `<p class="activity-empty">${label}</p>`;
  const group = (name, label, options, value) =>
    `<div class="activity-switch" role="group" aria-label="${label}">${options.map(([key, text]) =>
      `<button type="button" id="${name}-${key}" data-switch="${name}" value="${key}" aria-pressed="${value === key}">${text}</button>`).join('')}</div>`;
  const arrow = (key, label, glyph, disabled) =>
    `<button type="button" class="activity-arrow" aria-label="${label}" id="${key}" ${disabled ? 'disabled' : ''}>${icon(glyph)}</button>`;

  function loadProfile() {
    let value;
    try { value = JSON.parse(localStorage.getItem(PROFILE_KEY)); } catch {}
    return {
      name: typeof value?.name === 'string' && value.name.trim() ? value.name.trim().slice(0, 48) : 'Atlas User',
      username: /^[\w.-]{1,30}$/.test(value?.username || '') ? value.username : 'local',
      photo: /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(value?.photo || '') ? value.photo : '',
      featured: Array.isArray(value?.featured) ? value.featured.filter(id => typeof id === 'string').slice(0, 3) : []
    };
  }

  async function squarePhoto(file) {
    if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024)
      throw Error('Choose a PNG, JPEG or WebP up to 8 MB.');
    const photo = await createImageBitmap(file);
    try {
      const canvas = document.createElement('canvas'), edge = Math.min(photo.width, photo.height);
      canvas.width = canvas.height = 256;
      canvas.getContext('2d').drawImage(photo, (photo.width - edge) / 2, (photo.height - edge) / 2, edge, edge, 0, 0, 256, 256);
      return canvas.toDataURL('image/webp', .88);
    } finally { photo.close(); }
  }

  function heatmap(stats, year, metric, mode, today) {
    const start = dayOf(new Date(year, 0, 1)), end = dayOf(new Date(year + 1, 0, 1)) - 1;
    const first = start - asDate(start).getDay(), columns = Math.floor((end - first) / 7) + 1;
    let max = 0, total = 0;
    const points = [];
    for (let day = first; day <= end; day += mode === 'daily' ? 1 : 7) {
      const from = Math.max(day, start), to = Math.min(day + (mode === 'daily' ? 0 : 6), end, today);
      let value = 0;
      for (let d = from; d <= to; d++) value += stats.daily.get(d)?.[metric] || 0;
      total += value;
      if (mode === 'cumulative') value = total;
      max = Math.max(max, value);
      points.push({ value, from, to });
    }
    const cells = points.map(({ value, from, to }) => {
      if (from > to) return '<i class="outside"></i>';
      const label = (mode === 'cumulative' ? 'Through ' : from === to ? '' : date(from) + ' – ') +
        date(to) + ' · ' + fmt.format(value) + ' ' + metric;
      const level = value ? Math.ceil(5 * Math.sqrt(value / max)) : 0;
      return `<i data-level="${level}" data-hint="${html(label)}" role="img" aria-label="${html(label)}"></i>`;
    }).join('');
    const months = Array.from({length: 12}, (_, i) =>
      `<span>${new Date(year, i, 1).toLocaleDateString(undefined, { month: 'short' })}</span>`).join('');
    return `<div class="activity-heatmap ${mode}" style="--weeks:${columns}" tabindex="0" role="group"
      aria-label="${year} · ${fmt.format(total)} ${metric}">${cells}</div>
      <div class="activity-months">${months}</div>
      <div class="activity-heat-footer"><span class="heat-readout" aria-live="polite">${fmt.format(total)} ${metric} in ${year}</span>
      <span class="heat-key">Less <i></i><i data-level="1"></i><i data-level="3"></i><i data-level="5"></i> More</span></div>`;
  }

  const swatches = ['#72b6ff','#ffac69','#6cd49d','#f28db6','#b49aff','#57cec6'];
  const categoryColors = new Map([['Chat', 0], ['Code', 1], ['Web search', 2], ['Image creation', 3],
    ['Attachments', 4], ['Chord 3', 0], ['Echo 3', 1], ['Unrecorded', 5]]);
  function plot(rows, end, length, lines = false) {
    if (!rows.length) return empty('No activity in this period.');
    const total = rows.reduce((sum, row) => sum + row.total, 0);
    const available = new Set(swatches.map((_, i) => i));
    const colors = rows.map(row => {
      const index = categoryColors.get(row.name);
      if (available.delete(index)) return swatches[index];
    });
    colors.forEach((value, i) => { if (!value) { const next = available.values().next().value; colors[i] = swatches[next]; available.delete(next); } });
    const days = Array.from({length}, (_, i) => i);
    const max = Math.max(1, ...days.map(i => lines ? Math.max(...rows.map(row => row.values[i])) :
      rows.reduce((sum, row) => sum + row.values[i], 0)));
    const start = end - length + 1;
    const points = days.map(i => {
      const label = date(start + i) + ' · ' + (rows.filter(row => row.values[i])
        .map(row => row.name + ' ' + fmt.format(row.values[i])).join(' · ') || 'No activity');
      const bars = lines ? '' : rows.map((row, j) => row.values[i] ?
        `<i style="height:${100 * row.values[i] / max}%;background:${colors[j]}"></i>` : '').join('');
      return `<div class="activity-column" tabindex="${i === 0 ? 0 : -1}" role="img" aria-label="${html(label)}">${bars}</div>`;
    }).join('');
    const paths = lines ? `<svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">${rows.map((row, j) =>
      `<polyline vector-effect="non-scaling-stroke" stroke="${colors[j]}" points="${row.values.map((value, i) =>
        ((i + .5) * 1000 / length) + ',' + (100 - 100 * value / max)).join(' ')}"/>`).join('')}</svg>` : '';
    return `<div class="activity-chart ${lines ? 'trend' : ''}">
      <span class="chart-readout" aria-live="polite"></span>
      <div class="activity-plot"><span class="axis-max">${number(max)}</span><span class="axis-zero">0</span>${paths}${points}</div>
      <div class="activity-axis"><span>${date(start)}</span><span>${date(start + Math.floor(length / 2))}</span><span>${date(end)}</span></div>
      <div class="activity-legend">${rows.map((row, i) => `<div style="--key:${colors[i]}"><span>${html(row.name)}</span>
        <strong>${fmt.format(row.total)}</strong>${lines ? '' : `<small>${html(percent(row.total, total))}</small>`}</div>`).join('')}</div>
    </div>`;
  }

  function breakdown(rows) {
    if (!rows.length) return empty('No activity in this period.');
    const total = rows.reduce((sum, row) => sum + row.total, 0);
    return rows.map((row, i) => `<div class="usage-share"><span>${html(row.name)}</span>
      <div><i style="width:${row.total * 100 / total}%;background:${swatches[categoryColors.get(row.name) ?? i]}"></i></div>
      <strong>${fmt.format(row.total)}</strong><small>${html(percent(row.total, total))}</small></div>`).join('');
  }

  function history(turns, start, end, step, group) {
    const items = [];
    for (let to = end; to >= start; to -= step) {
      const from = Math.max(start, to - step + 1);
      const rows = series(turns, to, to - from + 1, group);
      if (!rows.length) continue;
      const total = rows.reduce((sum, row) => sum + row.total, 0);
      items.push(`<details><summary><span>${date(from)}${from === to ? '' : ' – ' + date(to)}</span><strong>${fmt.format(total)}</strong></summary>
        ${rows.map(row => `<div><span>${html(row.name)}</span><span>${fmt.format(row.total)}</span></div>`).join('')}</details>`);
    }
    return `<div><h4>${step === 1 ? 'Daily' : 'Weekly'} <span>Messages</span></h4><div class="activity-periods">${items.join('')}</div></div>`;
  }

  function topChats(stats, expanded) {
    const chats = stats.chats;
    return `<div class="activity-table">
      <div class="top-columns"><span>Chat</span><span>Messages</span><span>Share</span><span>Tokens</span></div>
      ${chats.slice(0, expanded ? chats.length : 5).map((chat, index) =>
        `<details><summary class="top-columns"><span dir="auto">${html(chat.title)}</span><span>${fmt.format(chat.turns.length)}</span>
          <span>${html(percent(chat.turns.length, stats.messages))}</span><span>${chat.tokens ? fmt.format(chat.tokens) : '—'}</span></summary>
          <div class="chat-detail"><span>${html([...new Set(chat.turns.map(t => t.model))].join(' · '))} · ${chat.tools} tool uses</span>
          <button type="button" class="activity-button" data-open-chat="${index}">Open chat ${icon('next')}</button></div></details>`).join('')}
      </div>${chats.length > 5 ? `<button type="button" class="activity-button" id="showMoreChats" aria-expanded="${expanded}">Show ${expanded ? 'less' : 'more'}</button>` : ''}`;
  }

  function mount({ openPanel, closePanel, getChats, openChat, onProfileChange }) {
    let profile = loadProfile(), turns, all, current, today, page, year, metric, mode;
    let tab, end, length, groupBy, expanded;
    const modal = document.createElement('div');
    modal.className = 'scrim';
    modal.id = 'activityModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'activityTitle');
    modal.innerHTML = `<section class="panel account-page">
      <header><h2 id="activityTitle"></h2><div id="activityActions"></div>
        <button type="button" class="panel-close" data-close="activityModal" aria-label="Close">${icon('close')}</button></header>
      <div class="activity-body" tabindex="0"></div>
    </section>`;
    document.body.append(modal);
    const $ = selector => modal.querySelector(selector);
    const body = $('.activity-body'), actions = $('#activityActions');
    function save(value) {
      try { localStorage.setItem(PROFILE_KEY, JSON.stringify(value)); }
      catch {
        $('#profileError').textContent = 'Could not save your profile. Check available local storage.';
        return false;
      }
      profile = value;
      onProfileChange();
      return true;
    }
    function show(destination) {
      page = destination;
      today = dayOf(Date.now());
      year = asDate(today).getFullYear();
      turns = collect(getChats(), today);
      all = summarize(turns, today);
      metric = all.measured ? 'tokens' : 'messages';
      mode = 'daily';
      tab = 'analytics';
      groupBy = 'feature';
      length = 30;
      end = today;
      expanded = false;
      render();
      body.scrollTop = 0;
      openPanel(modal);
    }
    function render(focusId) {
      const scroll = body.scrollTop;
      if (page === 'profile') renderProfile();
      else if (page === 'edit') renderEdit();
      else renderUsage();
      body.scrollTop = scroll;
      if (focusId) {
        const target = $('#' + focusId);
        (target?.disabled ? $('.activity-range button:not(:disabled)') : target)?.focus({ preventScroll: true });
      }
    }
    function coverage(stats) {
      return stats.measured
        ? `The local engine reported token counts for ${fmt.format(stats.measured)} of ${fmt.format(stats.messages)} saved turns.`
        : 'Token counts appear when a local model reports them. Older messages still count toward activity.';
    }
    function renderProfile() {
      $('#activityTitle').textContent = 'Profile';
      actions.innerHTML = `<button type="button" id="editProfile" class="activity-button">${icon('edit')}Edit profile</button>`;
      const dayLimit = asDate(today).getFullYear();
      const firstYear = all.days.length ? asDate(all.days[0]).getFullYear() : dayLimit;
      const pins = profile.featured.map(id => all.chats.findIndex(chat => chat.id === id)).filter(i => i >= 0);
      const pinned = pins.map(i => `<div class="featured-chat"><button type="button" data-featured-chat="${i}">
        <span dir="auto">${html(all.chats[i].title)}</span>${icon('next')}</button>
        <button type="button" aria-label="Remove from showcase" data-unpin="${i}">${icon('close')}</button></div>`).join('');
      const choices = all.chats.map((chat, i) => pins.includes(i) ? '' :
        `<option value="${i}">${html(chat.title)}</option>`).join('');
      const tools = series(turns, today, 30, 'tools');
      body.innerHTML = `<div class="profile-identity"><span class="account-avatar" aria-hidden="true"></span>
        <h3 dir="auto">${html(profile.name)}</h3><p>@${html(profile.username)}</p></div>
        <dl class="activity-stats">
          ${stat('Saved tokens', all.measured ? number(all.tokens) : '—')}
          ${stat('Peak daily tokens', all.measured ? number(all.peak) : '—')}
          ${stat('Longest task', duration(all.longest))}
          ${stat('Longest streak', days(all.best))}
          ${stat('Current streak', days(all.current))}
        </dl>
        <p class="activity-note">${coverage(all)}</p>
        <section><div class="activity-heading"><h3>Showcase</h3></div>
          <div class="profile-showcase">${pinned}
          ${!pins.length ? '<span>Keep up to three chats on your local profile.</span>' : ''}
          ${pins.length < 3 && choices ? `<select id="pinChat" aria-label="Add a chat to your showcase">
          <option value="">Add a chat</option>${choices}</select>` : ''}</div>
          <span id="profileError" role="alert"></span>
        </section>
        <section><div class="activity-heading">
          <h3><select aria-label="Activity metric" id="profileMetric"><option value="messages" ${metric === 'messages' ? 'selected' : ''}>Message activity</option>
          <option value="tokens" ${metric === 'tokens' ? 'selected' : ''}>Token activity</option></select></h3>
          ${group('mode', 'Activity frequency', [['daily','Daily'],['weekly','Weekly'],['cumulative','Cumulative']], mode)}
        </div>
        <div class="activity-range"><span>${year}</span>
          ${arrow('earlier','Previous year','back',year <= firstYear)}${arrow('later','Next year','next',year >= dayLimit)}</div>
        ${heatmap(all, year, metric, mode, today)}</section>
        <section><div class="activity-heading"><h3>Top tools</h3><small>Last 30 days</small></div>
          ${tools.length ? breakdown(tools) : empty('Image creation, web searches and attachments will appear here.')}</section>`;
      renderAvatar($('.profile-identity .account-avatar'), profile);
      const map = $('.activity-heatmap');
      const readout = $('.heat-readout'), original = readout.textContent;
      map.onpointerover = e => { if (e.target.dataset.hint) readout.textContent = e.target.dataset.hint; };
      map.onpointerleave = () => { readout.textContent = original; };
      const points = [...map.querySelectorAll('[data-hint]')];
      let pos = Math.max(0, points.length - 1);
      function highlight() {
        map.querySelector('.inspected')?.classList.remove('inspected');
        if (points[pos]) {
          points[pos].classList.add('inspected');
          readout.textContent = points[pos].dataset.hint;
        }
      }
      map.onfocus = highlight;
      map.onblur = () => { map.querySelector('.inspected')?.classList.remove('inspected'); readout.textContent = original; };
      map.onkeydown = event => {
        const stride = mode === 'daily' ? 7 : 1;
        const step = { ArrowLeft: -stride, ArrowRight: stride, ArrowUp: -1, ArrowDown: 1 }[event.key];
        if (step) { event.preventDefault(); pos = Math.min(points.length - 1, Math.max(0, pos + step)); highlight(); }
      };
    }

    function renderEdit() {
      $('#activityTitle').textContent = 'Edit profile';
      actions.replaceChildren();
      let photo = profile.photo;
      body.innerHTML = `<form id="profileForm">
        <span class="account-avatar" aria-hidden="true"></span>
        <div class="photo-actions"><button type="button" class="activity-button" id="choosePhoto">Choose photo</button>
          <input type="file" id="profileFile" accept="image/png,image/jpeg,image/webp" hidden>
          <button type="button" id="removePhoto" class="activity-button">Remove</button></div>
        <label>Display name<input name="displayName" id="profileName" maxlength="48" required autocomplete="off" dir="auto"></label>
        <label>Username<input name="username" id="profileUsername" required maxlength="30" autocapitalize="off" autocomplete="off" spellcheck="false" aria-describedby="usernameHint"></label>
        <small id="usernameHint">Use letters, numbers, periods, hyphens or underscores.</small>
        <p class="activity-note">Your profile stays on this device. Your name and photo are only used in the app.</p>
        <span id="profileError" role="alert"></span>
        <footer><button type="button" id="cancelEdit" class="activity-button">Cancel</button>
        <button class="activity-button primary" id="saveProfile" type="submit">Save changes</button></footer></form>`;
      const form = $('#profileForm'), name = $('#profileName'), username = $('#profileUsername');
      name.value = profile.name;
      username.value = profile.username;
      const error = $('#profileError'), file = $('#profileFile'), submit = $('#saveProfile');
      const preview = () => {
        renderAvatar($('#profileForm .account-avatar'), { photo, name: name.value.trim() || profile.name });
        $('#removePhoto').hidden = !photo;
      };
      preview();
      name.oninput = preview;
      $('#choosePhoto').onclick = () => file.click();
      $('#removePhoto').onclick = () => { photo = ''; preview(); $('#choosePhoto').focus(); };
      file.onchange = async () => {
        const selected = file.files[0];
        if (!selected) return;
        file.value = '';
        error.textContent = '';
        submit.disabled = $('#choosePhoto').disabled = $('#removePhoto').disabled = true;
        try {
          photo = await squarePhoto(selected);
          if (form.isConnected) preview();
        } catch (problem) { error.textContent = problem.message || 'Could not open this image.'; }
        finally {
          if (form.isConnected) submit.disabled = $('#choosePhoto').disabled = $('#removePhoto').disabled = false;
        }
      };
      form.onsubmit = event => {
        event.preventDefault();
        if (submit.disabled) return;
        const handle = username.value.trim().replace(/^@/, '');
        if (!name.value.trim()) { error.textContent = 'Enter a display name.'; name.focus(); return; }
        if (!/^[\w.-]{1,30}$/.test(handle)) { error.textContent = 'Choose a valid username of up to 30 characters.'; username.focus(); return; }
        if (save({ ...profile, name: name.value.trim(), username: handle, photo })) {
          page = 'profile';
          render('editProfile');
          body.scrollTop = 0;
        }
      };
    }

    function renderUsage() {
      $('#activityTitle').textContent = 'Usage & Analytics';
      actions.innerHTML = group('tab', 'Usage view', [['overview','Overview'],['analytics','Analytics']], tab);
      const start = end - length + 1;
      const selected = turns.filter(turn => turn.day >= start && turn.day <= end);
      current = summarize(selected, today);
      const rows = key => series(selected, end, length, key);
      const period = `<div class="activity-heading">
        <div><h3>${tab === 'analytics' ? 'Usage history' : 'Your activity'}</h3><small>Saved chats on this device · Local time</small></div>
        ${group('length','Date range',[['7','7d'],['30','30d']],String(length))}
        ${tab === 'analytics' && current.messages ? `<select id="groupBy" aria-label="Group usage">
        <option value="feature">By feature</option><option value="model">By model</option>
        <option value="start">By turn start</option></select>` : ''}
      </div>
      <div class="activity-range"><span>${date(start, asDate(start).getFullYear() !== asDate(end).getFullYear())} – ${date(end,true)}</span>
        ${arrow('earlier','Previous period','back',!all.days.length || start <= all.days[0])}
        ${arrow('later','Next period','next',end === today)}</div>`;
      if (!current.messages) {
        body.innerHTML = period + `<div class="empty-activity">${icon('usage')}
          <h3>${all.messages ? 'No activity in this period' : 'No messages yet'}</h3>
          <p class="activity-empty">${all.messages ? 'Choose another date range to see your activity.' :
            'Your charts will appear here when you send a message. Only chats saved on this device are included.'}</p>
        </div>`;
        return;
      }
      if (tab === 'overview') {
        body.innerHTML = period + `<dl class="activity-stats">
          ${stat('Messages',fmt.format(current.messages))}${stat('Chats',fmt.format(current.chats.length))}
          ${stat('Active days',current.days.length)}${stat('Tool uses',fmt.format(current.tools))}
          ${stat('Tokens',current.measured ? number(current.tokens) : '—')}</dl>
          <section><div class="activity-heading"><h3>Models</h3><small>Messages sent</small></div>${breakdown(rows('model'))}</section>
          <section><div class="activity-heading"><h3>Tokens</h3><small>Recorded by the local engine</small></div>
            <dl class="activity-stats">${stat('Prompt',current.input ? fmt.format(current.input) : '—')}
            ${stat('Generated',current.output ? fmt.format(current.output) : '—')}
            ${stat('Peak day',current.peak ? fmt.format(current.peak) : '—')}</dl>
            <p class="activity-note">${coverage(current)}</p></section>
          <section><div class="activity-heading"><h3>Features</h3></div>${breakdown(rows('feature'))}</section>`;
        return;
      }
      body.innerHTML = period + `<div class="activity-total">${fmt.format(current.messages)} <span>messages sent</span></div>
        ${plot(rows(groupBy), end, length)}
        <section><div class="activity-heading"><h3>Top chats</h3><small>By messages sent</small></div>
          ${topChats(current, expanded)}<p class="activity-note">${coverage(current)}</p></section>
        <section><div class="activity-heading"><h3>Activity by period</h3><small>${({ feature:'By feature', model:'By model', start:'By turn start' })[groupBy]}</small></div>
          <div class="usage-history">${history(selected,start,end,1,groupBy)}${history(selected,start,end,7,groupBy)}</div></section>
        <section><div class="activity-heading"><h3>Tool activity</h3><small>${fmt.format(current.tools)} uses</small></div>
          ${plot(rows('tools'), end, length, true)}</section>
        <section><div class="activity-heading"><h3>Messages</h3><small>By model</small></div>
          ${plot(rows('model'), end, length, true)}</section>`;
      $('#groupBy').value = groupBy;
      for (const chart of body.querySelectorAll('.activity-chart')) {
        const readout = chart.querySelector('.chart-readout');
        const showValue = event => {
          const column = event.target.closest('.activity-column');
          if (column) readout.textContent = column.getAttribute('aria-label');
        };
        chart.onpointerover = chart.onfocusin = showValue;
        chart.onpointerleave = chart.onfocusout = () => { readout.textContent = ''; };
        chart.onkeydown = event => {
          const column = event.target.closest('.activity-column');
          if (!column) return;
          const points = [...chart.querySelectorAll('.activity-column')], i = points.indexOf(column);
          const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: points.length - 1 }[event.key];
          if (next === undefined) return;
          event.preventDefault();
          if (!points[next]) return;
          column.tabIndex = -1;
          points[next].tabIndex = 0;
          points[next].focus({ preventScroll: true });
        };
      }
    }

    modal.addEventListener('change', event => {
      const { id, value } = event.target;
      if (id === 'profileMetric') metric = value;
      else if (id === 'groupBy') groupBy = value;
      else if (id === 'pinChat' && value !== '') {
        const featured = all.chats.filter(chat => profile.featured.includes(chat.id)).map(chat => chat.id);
        if (!save({ ...profile, featured: [...featured, all.chats[Number(value)].id] })) return;
      } else return;
      render(id);
      if (id === 'pinChat' && !$('#pinChat')) $('.featured-chat button')?.focus();
    });
    modal.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || button.disabled) return;
      const { id, dataset, value } = button;
      if (id === 'editProfile' || id === 'cancelEdit') {
        page = page === 'profile' ? 'edit' : 'profile';
        render(page === 'edit' ? 'profileName' : 'editProfile');
        body.scrollTop = 0;
        return;
      }
      if (dataset.openChat !== undefined || dataset.featuredChat !== undefined) {
        const chat = dataset.openChat !== undefined ? current.chats[dataset.openChat] : all.chats[dataset.featuredChat];
        closePanel(modal);
        openChat(chat.id);
        return;
      }
      if (dataset.unpin !== undefined) {
        if (save({ ...profile, featured: profile.featured.filter(id => id !== all.chats[dataset.unpin].id) })) render('pinChat');
        return;
      }
      if (dataset.switch === 'mode') mode = value;
      else if (dataset.switch === 'tab') { tab = value; body.scrollTop = 0; }
      else if (dataset.switch === 'length') { length = Number(value); end = today; expanded = false; }
      else if (id === 'showMoreChats') expanded = !expanded;
      else if (id === 'earlier' || id === 'later') {
        const direction = id === 'earlier' ? -1 : 1;
        if (page === 'profile') year += direction;
        else { end = Math.min(today, end + length * direction); expanded = false; }
      } else return;
      render(id);
    });
    return { showProfile: () => show('profile'), showUsage: () => show('usage'), getProfile: () => profile };
  }
  return { mount };
})();
