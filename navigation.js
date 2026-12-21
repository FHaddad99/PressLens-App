(() => {
  'use strict';
  // The canonical core declares a global function named history after the page starts.
  const browserHistory = window.history;
  // The existing additional-match adapter normalizes its deep-link hash with replaceState.
  const entryContext = browserHistory.state?.presslensContext;
  function install() {
    const onViewer = /\/viewer\/(match|PressLens_R21B_Viewer)\.html$/.test(location.pathname);
    const $ = id => document.getElementById(id);
    const home = new URL(onViewer ? '../' : './', location.href);
    const nav = document.createElement('a');
    nav.id = 'presslens-home';
    nav.href = home.href;
    const icon = document.createElement('span');
    icon.textContent = '⌂';
    icon.setAttribute('aria-hidden', 'true');
    nav.append(icon, 'Home');
    document.body.prepend(nav);
    if (!onViewer) return;

    // Chromium can restore these selects with no selected option on history traversal.
    // The qualified renderer reads selectedOptions[0] synchronously during startup.
    const selectedOptions = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedOptions').get;
    for (const id of ['lr-period', 'pl-player-phase']) {
      const select = $(id);
      if (!select) continue;
      Object.defineProperty(select, 'selectedOptions', {
        configurable: true,
        get() {
          if (this.selectedIndex < 0 && this.options.length) this.selectedIndex = 0;
          return selectedOptions.call(this);
        },
      });
    }
    const q = new URLSearchParams(location.search);
    const match = q.get('match') ?? '1899585';
    const prefix = 'presslens-viewer-';
    const controls = ['ev-type', 'ev-sub', 'ev-start-type', 'ev-end-type', 'ev-action-kind',
      'ev-def-phase', 'ev-search', 'ev-period-only', 'ev-follow', 'replay-context', 'ev-loop',
      'speed', 'rank-team', 'rank-window', 'rank-metric', 'lr-period', 'lr-team', 'card-team',
      'pl-player-phase', 'pp-team', 'pp-zoom'];
    const play = () => $('play');
    const playing = () => play()?.textContent.includes('Pause') ?? false;
    let range = null;
    const snapshot = () => window.presslensQualifiedSnapshot();
    function saveControls() {
      return Object.fromEntries(controls.flatMap(id => {
        const input = $(id);
        return input ? [[id, input.type === 'checkbox' ? input.checked : input.value]] : [];
      }));
    }
    function setControl(id, value) {
      const input = $(id);
      if (input.type === 'checkbox') input.checked = value;
      else input.value = value;
      input.dispatchEvent(new Event(id === 'ev-search' ? 'input' : 'change', {bubbles: true}));
    }
    function setSavedControls(values) {
      for (const [id, value] of Object.entries(values)) {
        const input = $(id);
        if (input && (input.tagName !== 'SELECT' || [...input.options].some(o => o.value === value))) {
          const current = input.type === 'checkbox' ? input.checked : input.value;
          if (current !== value) setControl(id, value);
        }
      }
    }
    function setSelection(ids) {
      if (typeof togglePlayerSelection !== 'function') return;
      const before = snapshot().selected.map(String);
      for (const id of before.filter(id => !ids.includes(id))) togglePlayerSelection(id, true);
      for (const id of ids.filter(id => !before.includes(id))) {
        if (D.ids.some(pid => String(pid) === id)) togglePlayerSelection(id, true);
      }
    }
    function seek(period, frame, withinAction = false) {
      const index = PLNAV.exact(period, frame);
      if (index == null) return false;
      if (withinAction) {
        const slider = $('seek');
        slider.value = index;
        slider.dispatchEvent(new Event('input', {bubbles: true}));
      } else if (snapshot().period !== period || snapshot().frame !== frame) {
        $('frame-jump').value = frame;
        $('frame-go').click();
      }
      return snapshot().period === period && snapshot().frame === frame;
    }
    function saveState() {
      const row = snapshot();
      const selectedAction = document.querySelector('.action-group[aria-current="true"]')?.dataset.rootId ?? null;
      return {match, period: row.period, frame: row.frame, players: row.selected.map(String),
        framework: $('r13d-basis')?.value || null, mode: $('mode-action')?.getAttribute('aria-pressed') === 'true',
        action: selectedAction, isPlaying: playing(), controls: saveControls(), range};
    }
    function analyticsDestination(state, preferred) {
      const dest = new URL('analytics.html', home);
      const players = preferred ? [preferred, ...state.players.filter(id => id !== preferred)] : state.players;
      dest.search = new URLSearchParams({match, period: state.period, frame: state.frame, players: players.join(',')});
      if (preferred) dest.searchParams.set('player', preferred);
      if (state.framework) dest.searchParams.set('framework', state.framework);
      return dest;
    }
    window.presslensAnalyticsHref = preferred => analyticsDestination(saveState(), preferred).href;
    document.addEventListener('click', event => {
      const target = event.target.closest('#pl-analytics-nav, #pl-player-analytics, [data-analytics-player]');
      if (!target || !window.presslensQualifiedSnapshot) return;
      const state = saveState();
      const dest = analyticsDestination(state, target.dataset.analyticsPlayer);
      if (!(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) {
        const token = crypto.randomUUID();
        try {
          const tokenIds = [...Array(sessionStorage.length)].map((_, k) => sessionStorage.key(k)).filter(k => k?.startsWith(prefix));
          if (tokenIds.length > 24) tokenIds.slice(0, tokenIds.length - 24).forEach(k => sessionStorage.removeItem(k));
          sessionStorage.setItem(prefix + token, JSON.stringify(state));
          browserHistory.replaceState({...browserHistory.state, presslensContext: token}, '');
          dest.searchParams.set('context', token);
        } catch {
          // The URL still carries an exact source key and stable player IDs for restricted storage modes.
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        location.assign(dest);
      } else if (target.tagName === 'A') {
        target.href = dest.href;
        event.stopImmediatePropagation();
      }
    }, true);

    function restoreAction(state) {
      if (!state.action || !state.mode) return false;
      const action = () => [...document.querySelectorAll('.action-group')].find(el => el.dataset.rootId === state.action);
      if (!action()) {
        const originalSearch = $('ev-search').value;
        setControl('ev-search', state.action.replace(/^derived-(?:fk|[a-z_]+)-/, ''));
        const button = action()?.querySelector('.ev-action-stack .action-seek');
        button?.click();
        setControl('ev-search', originalSearch);
        if (!button) return false;
      } else {
        action().querySelector('.ev-action-stack .action-seek')?.click();
      }
      if (playing()) play().click();
      return $('mode-action').getAttribute('aria-pressed') === 'true' && seek(state.period, state.frame, true);
    }
    function stopAtEnd(period, start, end) {
      range = {period, start, end};
      $('frame-status').textContent = `P${period} · Tactical replay ends at frame ${end}`;
      const check = () => {
        if (!range) return;
        const row = snapshot();
        if (row.period !== period || row.frame < start || (!playing() && row.frame > end)) {
          range = null;
          return;
        }
        if (row.frame >= end && playing()) {
          if (playing()) play().click();
          seek(period, end);
          range = null;
          return;
        }
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }
    function restore() {
      const token = q.get('context') ?? browserHistory.state?.presslensContext ?? entryContext;
      let state = null;
      try {
        if (token) state = JSON.parse(sessionStorage.getItem(prefix + token));
      } catch {}
      if (state?.match === match) {
        if (browserHistory.state?.presslensContext !== token) {
          browserHistory.replaceState({...browserHistory.state, presslensContext: token}, '');
        }
        setSelection(state.players);
        setSavedControls(state.controls);
        if (!restoreAction(state)) seek(state.period, state.frame);
        if (state.framework && $('r13d-basis')) setControl('r13d-basis', state.framework);
        if (state.range && snapshot().frame < state.range.end) stopAtEnd(state.range.period, state.range.start, state.range.end);
        if (state.isPlaying && !playing()) play().click();
      } else {
        const frame = q.get('frame'), period = Number(q.get('period'));
        if (frame !== null && period > 0) seek(period, Number(frame));
        const row = q.get('row');
        if (frame === null && row !== null && typeof D !== 'undefined') {
          const r = D.rows[Number(row)];
          if (r) seek(r.period, r.frame);
        }
        const selection = q.get('players') ?? q.get('player');
        if (selection) setSelection(selection.split(',').filter(id => /^\d+$/.test(id)));
        if (q.has('framework') && $('r13d-basis')) setControl('r13d-basis', q.get('framework'));
        if (q.get('evidence') === 'actual') {
          [...document.querySelectorAll('#r11-context-body button')].find(b => b.textContent === 'Actual profile')?.click();
        }
        if (q.has('end') && frame !== null && period > 0 && Number(q.get('end')) > Number(frame) &&
            PLNAV.exact(period, Number(q.get('end'))) !== null) {
          stopAtEnd(period, Number(frame), Number(q.get('end')));
        }
      }
      document.documentElement.dataset.presslensNavigation = 'ready';
    }
    const started = performance.now();
    function waitForViewer() {
      if (window.presslensQualifiedSnapshot && document.querySelector('.action-group')) restore();
      else if (performance.now() - started < 90000) requestAnimationFrame(waitForViewer);
    }
    requestAnimationFrame(waitForViewer);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, {once: true});
  else install();
})();
