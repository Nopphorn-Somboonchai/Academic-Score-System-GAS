import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  THEME_CHANGE_EVENT,
  THEME_COLORS,
  THEME_STORAGE_KEY,
  applyTheme,
  createThemeToggle,
  getStoredTheme,
  setTheme,
} from '../../src/components/theme.js';

// Synthetic stand-ins: an in-memory storage, a storage that throws (blocked/private mode),
// an <html> root that records attributes, and a minimal document for the toggle button.
function createMemoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => {
      data.set(key, String(value));
    },
  };
}

const throwingStorage = {
  getItem() {
    throw new Error('SecurityError');
  },
  setItem() {
    throw new Error('QuotaExceededError');
  },
};

function createFakeElement(tagName) {
  const attributes = {};
  const listeners = {};
  return {
    tagName,
    textContent: '',
    className: '',
    attributes,
    setAttribute(name, value) {
      attributes[name] = String(value);
    },
    getAttribute(name) {
      return Object.hasOwn(attributes, name) ? attributes[name] : null;
    },
    addEventListener(type, fn) {
      (listeners[type] ||= []).push(fn);
    },
    click() {
      for (const fn of listeners.click || []) fn({ type: 'click' });
    },
  };
}

function createFakeDocument() {
  return { createElement: (tag) => createFakeElement(tag) };
}

// GAS-D032: day (light) is the default; night is the stored opt-in.
describe('theme preference (kt-theme, day default)', () => {
  test('first visit with nothing stored is light', () => {
    assert.equal(getStoredTheme(createMemoryStorage()), 'light');
  });

  test('a stored dark choice is honoured', () => {
    assert.equal(getStoredTheme(createMemoryStorage({ 'kt-theme': 'dark' })), 'dark');
  });

  test('an unknown stored value falls back to light', () => {
    assert.equal(getStoredTheme(createMemoryStorage({ 'kt-theme': 'sepia' })), 'light');
  });

  test('blocked storage falls back to light without throwing', () => {
    assert.equal(getStoredTheme(throwingStorage), 'light');
    assert.equal(getStoredTheme(null), 'light');
  });

  test('setTheme applies data-bs-theme, persists the choice and announces the change', () => {
    const root = createFakeElement('html');
    const storage = createMemoryStorage();
    const target = new EventTarget();
    const seen = [];
    target.addEventListener(THEME_CHANGE_EVENT, (event) => seen.push(event.detail.theme));

    setTheme('light', { root, storage, eventTarget: target });

    assert.equal(THEME_STORAGE_KEY, 'kt-theme');
    assert.equal(root.getAttribute('data-bs-theme'), 'light');
    assert.equal(storage.data.get('kt-theme'), 'light');
    assert.deepEqual(seen, ['light']);
  });

  test('setTheme still switches the page when storage refuses to save', () => {
    const root = createFakeElement('html');
    assert.doesNotThrow(() => setTheme('light', { root, storage: throwingStorage, eventTarget: null }));
    assert.equal(root.getAttribute('data-bs-theme'), 'light');
  });
});

describe('UI04-05 theme toggle button (owner labels: กลางวัน / กลางคืน)', () => {
  test('in dark mode it is a plain button offering กลางวัน', () => {
    const root = createFakeElement('html');
    root.setAttribute('data-bs-theme', 'dark');
    const button = createThemeToggle({ doc: createFakeDocument(), root, storage: createMemoryStorage(), eventTarget: null });

    assert.equal(button.tagName, 'button');
    assert.equal(button.getAttribute('type'), 'button');
    assert.equal(button.getAttribute('data-action'), 'theme-toggle');
    assert.equal(button.textContent, 'กลางวัน');
    assert.equal(button.getAttribute('aria-label'), 'เปลี่ยนเป็นโหมดกลางวัน');
  });

  test('clicking switches to light, saves it, and the button then offers กลางคืน', () => {
    const root = createFakeElement('html');
    root.setAttribute('data-bs-theme', 'dark');
    const storage = createMemoryStorage();
    const button = createThemeToggle({ doc: createFakeDocument(), root, storage, eventTarget: null });

    button.click();
    assert.equal(root.getAttribute('data-bs-theme'), 'light');
    assert.equal(storage.data.get('kt-theme'), 'light');
    assert.equal(button.textContent, 'กลางคืน');
    assert.equal(button.getAttribute('aria-label'), 'เปลี่ยนเป็นโหมดกลางคืน');

    button.click();
    assert.equal(root.getAttribute('data-bs-theme'), 'dark');
    assert.equal(storage.data.get('kt-theme'), 'dark');
    assert.equal(button.textContent, 'กลางวัน');
  });
});

describe('UI05-05 theme-color meta sync', () => {
  test('applyTheme and setTheme sync meta[name="theme-color"] for dark and light modes', () => {
    assert.deepEqual(THEME_COLORS, { dark: '#121311', light: '#ffffff' });
    const meta = createFakeElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', '#121311');
    const doc = {
      querySelector: (selector) => (selector === 'meta[name="theme-color"]' ? meta : null),
    };
    const root = createFakeElement('html');
    root.ownerDocument = doc;

    applyTheme('light', root);
    assert.equal(meta.getAttribute('content'), '#ffffff');

    setTheme('dark', { root, storage: createMemoryStorage(), eventTarget: null });
    assert.equal(meta.getAttribute('content'), '#121311');
  });

  test('applyTheme does not throw when meta[name="theme-color"] is absent', () => {
    const root = createFakeElement('html');
    root.ownerDocument = { querySelector: () => null };
    assert.doesNotThrow(() => applyTheme('light', root));
    assert.equal(root.getAttribute('data-bs-theme'), 'light');
  });
});
