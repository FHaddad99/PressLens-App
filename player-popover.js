(() => {
  'use strict';
  if (!document.getElementById('pitch')) return;

  const popup = document.createElement('section');
  popup.id = 'pl-player-popover';
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-labelledby', 'pl-popover-name');
  popup.setAttribute('aria-describedby', 'pl-popover-description');
  const topLayer = typeof popup.showPopover === 'function';
  if (topLayer) popup.setAttribute('popover', 'manual');
  popup.hidden = true;
  popup.innerHTML = '<h2 id="pl-popover-name"></h2><p id="pl-popover-meta"></p>' +
    '<p id="pl-popover-description">Explore this player’s suppression performance, contextual analysis and tactical examples.</p>' +
    '<div class="pl-popup-actions"><a class="pl-primary" id="pl-popover-analytics">Open Player Analytics</a>' +
    '<button type="button" id="pl-popover-close">Continue viewing match</button></div>';
  document.body.append(popup);
  const name = popup.querySelector('#pl-popover-name');
  const meta = popup.querySelector('#pl-popover-meta');
  const link = popup.querySelector('#pl-popover-analytics');
  let player, frame;

  function rowFor(target) {
    return [...(document.getElementById(target.table)?.querySelectorAll('[data-player-id]') ?? [])]
      .find(row => row.dataset.playerId === target.id && row.dataset.measurementPhase === target.phase);
  }

  function close(restoreFocus = false) {
    if (!player) return;
    const row = restoreFocus ? rowFor(player) : null;
    player = null;
    observer.disconnect();
    cancelAnimationFrame(frame);
    frame = null;
    if (topLayer) popup.hidePopover();
    popup.hidden = true;
    row?.focus({preventScroll: true});
  }

  function viewportBounds() {
    const view = window.visualViewport;
    const left = view?.offsetLeft ?? 0;
    const top = view?.offsetTop ?? 0;
    return {left, top, right: left + (view?.width ?? innerWidth), bottom: top + (view?.height ?? innerHeight)};
  }

  function visibleAnchor(row, view) {
    if (!row || !row.getClientRects().length) return null;
    const target = row.firstElementChild || row;
    const rect = target.getBoundingClientRect();
    let above = view.top, below = view.bottom;
    for (let p = target.parentElement; p && p !== document.body; p = p.parentElement) {
      if (!/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowY)) continue;
      const box = p.getBoundingClientRect();
      above = Math.max(above, box.top);
      below = Math.min(below, box.bottom);
    }
    if (rect.bottom <= above || rect.top >= below) return null;
    return {left: rect.left, top: Math.max(rect.top, above), bottom: Math.min(rect.bottom, below)};
  }

  function position(reveal = false) {
    frame = null;
    if (!player) return;
    const view = viewportBounds();
    const row = rowFor(player);
    let anchor = visibleAnchor(row, view);
    if (!anchor && reveal && row?.getClientRects().length) {
      // Selecting a player can expand a panel above the clicked table.
      row.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'});
      anchor = visibleAnchor(row, view);
    }
    if (anchor) player.anchor = anchor;
    else if (!player.anchor) return close();
    const rect = player.anchor;
    const margin = 8;
    popup.style.maxWidth = Math.max(0, view.right - view.left - 2 * margin) + 'px';
    popup.style.maxHeight = Math.max(0, view.bottom - view.top - 2 * margin) + 'px';
    const {width, height} = popup.getBoundingClientRect();
    const left = Math.max(view.left + margin, Math.min(rect.left, view.right - width - margin));
    const after = rect.bottom + margin;
    const before = rect.top - height - margin;
    const preferred = after + height <= view.bottom - margin ? after : before;
    const top = Math.max(view.top + margin, Math.min(preferred, view.bottom - height - margin));
    popup.style.left = left + 'px';
    popup.style.top = top + 'px';
  }

  function queuePosition() {
    if (player && frame == null) frame = requestAnimationFrame(() => position());
  }

  const observer = new MutationObserver(queuePosition);
  function refreshLink() {
    if (!player) return;
    link.href = window.presslensAnalyticsHref(player.id);
  }

  window.presslensOpenPlayerPopover = next => {
    close();
    const table = document.getElementById(next.table);
    if (!table || typeof window.presslensAnalyticsHref !== 'function') return;
    player = next;
    name.textContent = next.name;
    meta.textContent = [next.team, next.position === '—' ? '' : next.position].filter(Boolean).join(' · ');
    link.dataset.analyticsPlayer = next.id;
    refreshLink();
    popup.hidden = false;
    const before = document.activeElement;
    if (topLayer) popup.showPopover();
    position(true);
    if (!player) return;
    observer.observe(table, {childList: true, subtree: true});
    if (next.keyboard) link.focus({preventScroll: true});
    else if (before !== document.body && before?.isConnected && popup.contains(document.activeElement)) {
      before.focus({preventScroll: true});
    }
  };
  window.presslensClosePlayerPopover = () => close();
  popup.querySelector('#pl-popover-close').addEventListener('click', () => close(true));
  link.addEventListener('contextmenu', refreshLink);
  document.addEventListener('pointerdown', event => {
    if (!popup.contains(event.target)) close();
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && player) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close(popup.contains(document.activeElement));
    }
  }, true);
  document.addEventListener('scroll', queuePosition, true);
  window.addEventListener('resize', queuePosition);
  window.visualViewport?.addEventListener('resize', queuePosition);
  window.visualViewport?.addEventListener('scroll', queuePosition);
})();
