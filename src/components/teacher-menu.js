// Left hamburger menu for teacher pages (UI04-06a, owner request 2026-12-05).
// A native <dialog> opened with showModal(): the browser keeps focus inside the panel, makes the
// page behind it inert and closes it on Esc, so no library or inline script is needed (CSP unchanged).
// The dialog lives on <body>, outside #app, because the header is rebuilt on every render; each
// render asks for a fresh toggle button. Presentation only: links are plain <a href> handled by
// the existing router (its unsaved-changes guard still runs on /teacher/scores).
import { TEACHER_MENU_ID, getTeacherMenuItems } from './navigation.js';

const TITLE_ID = `${TEACHER_MENU_ID}-title`;
const SVG_NS = 'http://www.w3.org/2000/svg';

// Two stroked glyphs drawn here instead of importing the icon inventory (icons.js), which would
// add ~4.5 kB gzip to the entry bundle that every public visitor downloads.
const GLYPHS = Object.freeze({
  bars: 'M4 7h16M4 12h16M4 17h16',
  xmark: 'M6 6l12 12M18 6L6 18',
});

function createGlyph(doc, name) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '1em');
  svg.setAttribute('height', '1em');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', 'kt-icon');
  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', GLYPHS[name]);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2');
  path.setAttribute('stroke-linecap', 'round');
  svg.append(path);
  return svg;
}

export function createTeacherMenu({ doc = globalThis.document } = {}) {
  let dialog = null;
  let toggle = null;
  const links = new Map();

  function setExpanded(open) {
    toggle?.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function close() {
    if (dialog?.open) {
      dialog.close();
    }
  }

  function buildDialog() {
    dialog = doc.createElement('dialog');
    dialog.id = TEACHER_MENU_ID;
    dialog.className = 'app-teacher-menu';
    dialog.setAttribute('aria-labelledby', TITLE_ID);

    const panel = doc.createElement('div');
    panel.className = 'app-teacher-menu-panel';

    const head = doc.createElement('div');
    head.className = 'app-teacher-menu-head';
    const title = doc.createElement('h2');
    title.id = TITLE_ID;
    title.className = 'app-teacher-menu-title';
    title.textContent = 'เมนูครู';
    const closeButton = doc.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'app-nav-btn app-icon-btn';
    closeButton.setAttribute('data-action', 'teacher-menu-close');
    closeButton.setAttribute('aria-label', 'ปิดเมนู');
    closeButton.append(createGlyph(doc, 'xmark'));
    closeButton.addEventListener('click', close);
    head.append(title, closeButton);

    const nav = doc.createElement('nav');
    nav.setAttribute('aria-label', 'เมนูหน้าครูประจำวิชา');
    const list = doc.createElement('ul');
    list.className = 'app-teacher-menu-list';
    for (const item of getTeacherMenuItems(null)) {
      const li = doc.createElement('li');
      const link = doc.createElement('a');
      link.className = 'app-subnav-link';
      link.setAttribute('href', `#${item.href}`);
      link.textContent = item.label;
      // Close first so a blocked navigation (unsaved scores) shows its prompt on an active page.
      link.addEventListener('click', close);
      links.set(item.href, link);
      li.append(link);
      list.append(li);
    }
    nav.append(list);
    panel.append(head, nav);
    dialog.append(panel);

    // The panel fills the dialog box, so a click whose target is the dialog itself hit the backdrop.
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) {
        close();
      }
    });
    dialog.addEventListener('close', () => {
      setExpanded(false);
      // The opener may have been replaced by a re-render while the menu was open; the native
      // restore then targets the detached button and focus stays inside the closed dialog.
      const focused = doc.activeElement;
      const lost = !focused || focused === doc.body || dialog.contains(focused);
      if (!dialog.open && lost && toggle?.isConnected) {
        toggle.focus();
      }
    });

    doc.body.append(dialog);
  }

  function markCurrent(activePath) {
    for (const item of getTeacherMenuItems(activePath)) {
      const link = links.get(item.href);
      if (item.current) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    }
  }

  function createToggle(activePath) {
    if (!dialog) {
      buildDialog();
    }
    markCurrent(activePath);

    toggle = doc.createElement('button');
    toggle.type = 'button';
    toggle.className = 'app-nav-btn app-icon-btn';
    toggle.setAttribute('data-action', 'teacher-menu-toggle');
    toggle.setAttribute('aria-label', 'เปิดเมนูครู');
    toggle.setAttribute('aria-haspopup', 'dialog');
    toggle.setAttribute('aria-controls', TEACHER_MENU_ID);
    toggle.append(createGlyph(doc, 'bars'));
    setExpanded(dialog.open);
    toggle.addEventListener('click', () => {
      if (!dialog.open) {
        dialog.showModal();
        setExpanded(true);
      }
    });
    return toggle;
  }

  // Called on renders without a teacher session (signed out, loading, public pages).
  function hide() {
    close();
    toggle = null;
  }

  return { createToggle, hide, close };
}
