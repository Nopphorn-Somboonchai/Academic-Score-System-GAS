// Day/night display preference (GAS-D032 monochrome day/night).
// Day is the default; the only thing stored is the choice itself under `kt-theme`
// (no personal data). Presentation only: no routing, auth or server access.

export const THEME_STORAGE_KEY = 'kt-theme';
export const THEME_CHANGE_EVENT = 'kt-themechange';
export const THEME_COLORS = Object.freeze({
  dark: '#121311',
  light: '#ffffff',
});

const DEFAULT_THEME = 'light';

// Owner-approved labels: the button names the mode it switches to.
const TOGGLE_COPY = Object.freeze({
  dark: Object.freeze({ text: 'กลางวัน', label: 'เปลี่ยนเป็นโหมดกลางวัน' }),
  light: Object.freeze({ text: 'กลางคืน', label: 'เปลี่ยนเป็นโหมดกลางคืน' }),
});

function normalizeTheme(value) {
  return value === 'dark' ? 'dark' : DEFAULT_THEME;
}

// Reading `localStorage` itself throws when storage is blocked by the browser.
function getDefaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function getDefaultRoot() {
  return globalThis.document?.documentElement ?? null;
}

export function getStoredTheme(storage = getDefaultStorage()) {
  try {
    return normalizeTheme(storage?.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

export function getActiveTheme(root = getDefaultRoot()) {
  return normalizeTheme(root?.getAttribute('data-bs-theme'));
}

export function applyTheme(theme, root = getDefaultRoot(), doc = root?.ownerDocument ?? globalThis.document) {
  const next = normalizeTheme(theme);
  root?.setAttribute('data-bs-theme', next);
  const meta = doc?.querySelector?.('meta[name="theme-color"]');
  meta?.setAttribute('content', THEME_COLORS[next]);
}

export function setTheme(
  theme,
  {
    root = getDefaultRoot(),
    storage = getDefaultStorage(),
    eventTarget = globalThis.document,
    doc = root?.ownerDocument ?? globalThis.document,
  } = {}
) {
  const next = normalizeTheme(theme);
  applyTheme(next, root, doc);
  try {
    storage?.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // The page still switches; the choice just is not remembered.
  }
  eventTarget?.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: { theme: next } }));
  return next;
}

export function createThemeToggle({
  doc = globalThis.document,
  root = getDefaultRoot(),
  storage = getDefaultStorage(),
  eventTarget = globalThis.document,
} = {}) {
  const button = doc.createElement('button');
  button.className = 'app-nav-btn app-theme-toggle';
  button.setAttribute('type', 'button');
  button.setAttribute('data-action', 'theme-toggle');

  const sync = () => {
    const copy = TOGGLE_COPY[getActiveTheme(root)];
    button.textContent = copy.text;
    button.setAttribute('aria-label', copy.label);
    button.setAttribute('title', copy.label);
  };

  button.addEventListener('click', () => {
    const next = getActiveTheme(root) === 'dark' ? 'light' : 'dark';
    setTheme(next, { root, storage, eventTarget });
    sync();
  });

  sync();
  return button;
}
