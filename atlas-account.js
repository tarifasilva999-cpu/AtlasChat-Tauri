'use strict';

window.AtlasAccount = (() => {
  const glyphs = {
    profile: '<circle cx="12" cy="8" r="3.5"/><path d="M4.7 20a7.3 6 0 0 1 14.6 0"/>',
    usage: '<path d="M4 20V10m5.4 10V4m5.3 16v-6M20 20V7"/>',
    personalize: '<path d="M4 7h3m4 0h9M4 17h9m4 0h3"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
    settings: '<path d="m9.6 3 .6-1h3.6l.8 2.6 2.1 1.2 2.6-.6 1.8 3.1-1.8 2v3.4l1.8 2-1.8 3.1-2.6-.6-2.1 1.2-.8 2.6h-3.6l-.8-2.6-2.1-1.2-2.6.6-1.8-3.1 1.8-2v-3.4l-1.8-2 1.8-3.1 2.6.6 2.1-1.2Z"/><circle cx="12" cy="12" r="3.3"/>',
    help: '<circle cx="12" cy="12" r="9.3"/><path d="M9 9a3 3 0 1 1 4.4 2.7c-1 .5-1.4.9-1.4 2.2m0 3h.01"/>',
    about: '<circle cx="12" cy="12" r="9.3"/><path d="M12 11v5m0-9h.01"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    expand: '<path d="m8 9 4-4 4 4m-8 6 4 4 4-4"/>',
    back: '<path d="m14 6-6 6 6 6"/>',
    next: '<path d="m10 6 6 6-6 6"/>',
    edit: '<path d="m4 16-1 5 5-1L20 8a2.8 2.8 0 0 0-4-4L4 16Zm10-10 4 4"/>'
  };
  const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24">' + glyphs[name] + '</svg>';
  const identity = '<span class="account-avatar" aria-hidden="true"></span><span class="account-copy"><strong dir="auto"></strong><small></small></span>';

  function renderAvatar(node, profile) {
    node.replaceChildren();
    if (profile.photo) {
      const image = document.createElement('img');
      image.alt = '';
      image.src = profile.photo;
      node.append(image);
    } else {
      const words = profile.name.trim().split(/\s+/u);
      const initials = [words[0], words.length > 1 && words.at(-1)].filter(Boolean);
      node.textContent = initials.map(word => Array.from(word)[0]).join('').toLocaleUpperCase();
    }
  }

  function mount({ getProfile, routes, beforeOpen }) {
    const expanded = document.getElementById('accountBtn');
    const compact = document.getElementById('accountCompact');
    const buttons = [expanded, compact];
    expanded.innerHTML = identity + icon('expand');
    compact.innerHTML = '<span class="account-avatar" aria-hidden="true"></span>';
    const menu = document.createElement('div');
    menu.id = 'accountMenu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Account');
    menu.hidden = true;
    const row = (action, text) => '<button type="button" role="menuitem" tabindex="-1" data-account="' +
      action + '"' + (action === 'settings' ? ' id="settingsBtn"' : '') + '>' + icon(action) + text + '</button>';
    menu.innerHTML = '<div class="account-heading" role="presentation">' + identity + '</div>' +
      '<hr role="separator">' + row('profile', 'Profile') + row('usage', 'Usage &amp; Analytics') +
      '<hr role="separator">' + row('personalize', 'Personalization') + row('settings', 'Settings') +
      '<hr role="separator">' + row('help', 'Help') + row('about', 'About Luminosity');
    // A transformed sidebar would otherwise contain and clip the fixed popup.
    document.body.append(menu);
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    let opener = null;

    function refresh() {
      const profile = getProfile();
      for (const host of [...buttons, menu]) {
        renderAvatar(host.querySelector('.account-avatar'), profile);
        if (host !== compact) {
          host.querySelector('strong').textContent = profile.name;
          host.querySelector('small').textContent = host === menu ? '@' + profile.username : 'On this device';
        }
      }
      for (const button of buttons) button.setAttribute('aria-label', 'Account menu for ' + profile.name);
    }
    function close(restore = false) {
      if (!opener) return;
      const previous = opener;
      opener = null;
      previous.setAttribute('aria-expanded', 'false');
      menu.hidden = true;
      if (restore) previous.focus({ preventScroll: true });
    }
    function place() {
      if (!opener) return;
      if (!opener.getClientRects().length || opener.closest('[inert]')) return close();
      const rect = opener.getBoundingClientRect();
      const gap = 8;
      const width = Math.min(innerWidth - 2 * gap, Math.max(268, rect.width));
      menu.style.width = width + 'px';
      menu.style.left = Math.max(gap, Math.min(rect.left, innerWidth - width - gap)) + 'px';
      menu.style.bottom = (innerHeight - rect.top + gap) + 'px';
      menu.style.maxHeight = Math.max(0, rect.top - 2 * gap) + 'px';
    }
    function open(button, index = 0) {
      close();
      beforeOpen();
      opener = button;
      opener.setAttribute('aria-expanded', 'true');
      menu.hidden = false;
      place();
      menu.scrollTop = 0;
      items.at(index).focus({ preventScroll: true });
      items.at(index).scrollIntoView({ block: 'nearest' });
    }
    for (const button of buttons) {
      button.onclick = () => opener === button ? close(true) : open(button);
      button.onkeydown = event => {
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        event.preventDefault();
        open(button, event.key === 'ArrowUp' ? -1 : 0);
      };
    }
    menu.onclick = event => {
      const action = event.target.closest('[data-account]')?.dataset.account;
      if (!action) return;
      close(true);
      routes[action]();
    };
    menu.onkeydown = event => {
      if (event.key === 'Tab') { close(true); return; }
      const index = items.indexOf(document.activeElement);
      const next = { ArrowDown: (index + 1) % items.length, ArrowUp: (index + items.length - 1) % items.length,
        Home: 0, End: items.length - 1 }[event.key];
      if (next !== undefined) {
        event.preventDefault();
        items[next].focus();
      }
    };
    document.addEventListener('keydown', event => {
      if (opener && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        close(true);
      }
    }, true);
    const dismiss = event => {
      if (opener && !menu.contains(event.target) && !opener.contains(event.target)) close();
    };
    for (const type of ['pointerdown', 'click', 'focusin']) document.addEventListener(type, dismiss, true);
    window.addEventListener('blur', () => close());
    window.addEventListener('resize', place);
    const size = new ResizeObserver(place);
    buttons.forEach(button => size.observe(button));
    const sidebar = expanded.closest('.sidebar');
    new MutationObserver(place).observe(sidebar, { attributes: true, attributeFilter: ['inert'] });
    sidebar.addEventListener('transitionend', place);
    refresh();
    return { refresh, close };
  }
  return { mount, renderAvatar, icon };
})();
