(() => {
  'use strict';
  const guideBase = document.currentScript ? document.currentScript.src : location.href;
  const key = 'presslens-welcome-complete';
  const openButton = document.createElement('button');
  openButton.type = 'button';
  openButton.id = 'presslens-guide-open';
  openButton.setAttribute('aria-haspopup', 'dialog');
  openButton.setAttribute('aria-controls', 'pl-guide-dialog');
  openButton.innerHTML = '<span aria-hidden="true"></span>Quick Start Guide';
  const dialog = document.createElement('dialog');
  dialog.id = 'pl-guide-dialog';
  document.body.append(openButton, dialog);

  let content, trigger, resume = false, requested = 0;
  function remembered() {
    try { return localStorage.getItem(key) === 'yes'; }
    catch { try { return sessionStorage.getItem(key) === 'yes'; } catch { return false; } }
  }
  function remember() {
    try { localStorage.setItem(key, 'yes'); }
    catch { try { sessionStorage.setItem(key, 'yes'); } catch {} }
  }

  function loadGuide() {
    content ??= fetch(new URL('guide.html', guideBase)).then(async response => {
      if (!response.ok) throw new Error('Quick Start Guide is unavailable');
      const template = document.createElement('template');
      template.innerHTML = await response.text();
      dialog.append(template.content);
    }).catch(error => {
      content = null;
      throw error;
    });
    return content;
  }

  function showPanel(welcome, topic) {
    dialog.dataset.panel = welcome ? 'welcome' : 'guide';
    dialog.querySelector('.pl-welcome').hidden = !welcome;
    dialog.querySelector('.pl-guide-full').hidden = welcome;
    const title = welcome ? 'pl-welcome-title' : 'pl-guide-title';
    dialog.setAttribute('aria-labelledby', title);
    if (topic) jump(topic);
    else document.getElementById(title).focus({preventScroll: true});
  }

  function jump(topic) {
    const heading = document.getElementById('pl-guide-' + topic);
    if (!heading || !dialog.contains(heading)) return;
    const details = heading.closest('details');
    if (details) details.open = true;
    const reader = dialog.querySelector('.pl-guide-reader');
    reader.scrollTop += heading.getBoundingClientRect().top - reader.getBoundingClientRect().top - 15;
    heading.focus({preventScroll: true});
    for (const item of dialog.querySelectorAll('.pl-guide-topics [data-guide-section]')) {
      item.setAttribute('aria-current', item.dataset.guideSection === (topic === 'support' ? 'analytics' : topic) ? 'location' : 'false');
    }
  }

  async function open({welcome = false, topic, from} = {}) {
    const id = ++requested;
    try { await loadGuide(); }
    catch {
      if (welcome || id !== requested) return;
      const message = document.createElement('p');
      message.className = 'pl-guide-load-error';
      message.setAttribute('role', 'status');
      message.textContent = 'The guide could not load. Select Quick Start Guide to retry.';
      document.querySelector('.pl-guide-load-error')?.remove();
      document.body.append(message);
      return;
    }
    if (id !== requested) return;
    document.querySelector('.pl-guide-load-error')?.remove();
    if (!dialog.open) {
      window.presslensClosePlayerPopover?.();
      trigger = from;
      const play = document.getElementById('play');
      resume = Boolean(window.presslensQualifiedSnapshot && play?.textContent.includes('Pause'));
      if (resume) play.click();
      dialog.showModal();
    }
    showPanel(welcome, topic);
  }

  function close() {
    remember();
    dialog.close();
  }

  dialog.addEventListener('close', () => {
    if (resume) {
      const play = document.getElementById('play');
      if (play && !play.textContent.includes('Pause')) play.click();
    }
    resume = false;
    trigger?.focus({preventScroll: true});
    trigger = null;
  });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('click', event => {
    const action = event.target.closest('[data-guide-action]')?.dataset.guideAction;
    const topic = event.target.closest('[data-guide-section]')?.dataset.guideSection;
    if (action === 'close') close();
    else if (action === 'full') {
      remember();
      showPanel(false, 'overview');
    } else if (topic) jump(topic);
  });
  document.addEventListener('keydown', event => {
    if (!dialog.open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    } else if (event.code === 'Space' || event.key === ' ') {
      // Keep the page-wide playback shortcut outside the guide's focus trap.
      event.stopPropagation();
    }
  }, true);
  document.addEventListener('click', event => {
    const button = event.target.closest('#presslens-guide-open, [data-guide-topic]');
    if (button) open({from: button, topic: button.dataset.guideTopic ?? 'overview'});
  });
  if (!remembered()) open({welcome: true, from: openButton});
})();
