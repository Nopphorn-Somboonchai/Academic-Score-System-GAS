// Public-page mobile disclosure menu (< 768px, spec §1.12 O2, UI05-01).
// Presentation only: toggles aria-expanded and data-mobile-open on the single #app-mobile-menu
// <nav> without duplicating links, handles Escape (returning focus to the toggle), closes on link
// clicks/outside clicks/desktop resize, and keeps DOM order aligned with visual order (WCAG 2.4.3).
// Draws tiny stroked bars/xmark glyphs locally (like teacher-menu.js) to stay within the entry JS
// gzip budget instead of importing the full icons.js inventory.
import { MOBILE_MENU_ID } from './navigation.js';

const DESKTOP_MEDIA = '(min-width: 768px)';
const SVG_NS = 'http://www.w3.org/2000/svg';

const GLYPHS = Object.freeze({
  bars: 'M4 7h16M4 12h16M4 17h16',
  xmark: 'M6 6l12 12M18 6L6 18',
});

const LABELS = Object.freeze({
  open: 'เปิดเมนูหลัก',
  close: 'ปิดเมนูหลัก',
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
  return { svg, path };
}

export function createPublicMobileMenu({ doc = globalThis.document, win = globalThis.window } = {}) {
  let teardown = null;

  function cleanup() {
    if (teardown) {
      teardown();
      teardown = null;
    }
  }

  function attach({ header, container, start, controls, nav }) {
    cleanup();

    let isOpen = false;
    nav.id = MOBILE_MENU_ID;
    nav.setAttribute('data-mobile-open', 'false');

    const toggle = doc.createElement('button');
    toggle.type = 'button';
    toggle.className = 'app-nav-btn app-icon-btn app-mobile-menu-toggle';
    toggle.setAttribute('data-action', 'mobile-menu-toggle');
    toggle.setAttribute('aria-controls', MOBILE_MENU_ID);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', LABELS.open);
    const glyph = createGlyph(doc, 'bars');
    toggle.append(glyph.svg);
    controls.append(toggle);

    const setOpen = (nextOpen, { restoreFocus = false } = {}) => {
      if (isOpen === nextOpen) {
        return;
      }
      isOpen = nextOpen;
      nav.setAttribute('data-mobile-open', isOpen ? 'true' : 'false');
      toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      toggle.setAttribute('aria-label', isOpen ? LABELS.close : LABELS.open);
      glyph.path.setAttribute('d', GLYPHS[isOpen ? 'xmark' : 'bars']);
      if (!isOpen && restoreFocus && toggle.isConnected) {
        toggle.focus();
      }
    };

    const mql = typeof win?.matchMedia === 'function' ? win.matchMedia(DESKTOP_MEDIA) : null;
    let isDesktop = mql ? mql.matches : true;

    const applyOrder = (desktop) => {
      // Desktop: Brand -> Nav links -> Controls (theme toggle).
      // Mobile:  Brand -> Controls (theme toggle + hamburger) -> Disclosure Nav links.
      // Visual order and keyboard Tab order stay identical at every width (WCAG 2.4.3).
      if (desktop) {
        container.replaceChildren(start, nav, controls);
      } else {
        container.replaceChildren(start, controls, nav);
      }
    };
    applyOrder(isDesktop);

    const handleToggleClick = () => {
      setOpen(!isOpen);
    };

    const handleNavClick = (event) => {
      if (isOpen && event.target instanceof Element && event.target.closest('a[href], button')) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && isOpen) {
        event.preventDefault();
        setOpen(false, { restoreFocus: true });
      }
    };

    const handleDocClick = (event) => {
      if (!isOpen) {
        return;
      }
      const path = typeof event.composedPath === 'function' ? event.composedPath() : null;
      const insideHeader = path
        ? path.includes(header)
        : event.target instanceof Node && header.contains(event.target);
      if (!insideHeader) {
        setOpen(false);
      }
    };

    const handleMediaChange = (event) => {
      const nextDesktop = Boolean(event.matches);
      if (nextDesktop === isDesktop) {
        return;
      }
      isDesktop = nextDesktop;
      if (isOpen) {
        setOpen(false);
      }
      applyOrder(isDesktop);
    };

    toggle.addEventListener('click', handleToggleClick);
    nav.addEventListener('click', handleNavClick);
    doc.addEventListener('keydown', handleKeyDown);
    doc.addEventListener('click', handleDocClick);
    mql?.addEventListener('change', handleMediaChange);

    teardown = () => {
      isOpen = false;
      toggle.removeEventListener('click', handleToggleClick);
      nav.removeEventListener('click', handleNavClick);
      doc.removeEventListener('keydown', handleKeyDown);
      doc.removeEventListener('click', handleDocClick);
      mql?.removeEventListener('change', handleMediaChange);
    };

    return toggle;
  }

  return { attach, cleanup };
}
