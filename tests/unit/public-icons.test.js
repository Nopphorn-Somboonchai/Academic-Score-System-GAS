import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createIcon } from '../../src/components/icons.js';
import { PUBLIC_ICON_NAMES, createPublicIcon } from '../../src/components/public-icons.js';

function createFakeDocument() {
  const makeNode = (namespace, tagName) => ({
    namespace,
    tagName,
    attributes: {},
    children: [],
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    append(...nodes) {
      this.children.push(...nodes);
    },
  });
  return {
    createElementNS(namespace, tagName) {
      return makeNode(namespace, tagName);
    },
  };
}

const SVG_NS = 'http://www.w3.org/2000/svg';

describe('UI06-01 public icon subset (7 FA 6.4.0 icons for student entry budget)', () => {
  test('exposes only the 7 approved public icons', () => {
    assert.deepEqual([...PUBLIC_ICON_NAMES].sort(), [
      'circle-check',
      'circle-info',
      'circle-xmark',
      'database',
      'magnifying-glass',
      'rotate-right',
      'triangle-exclamation',
    ]);
  });

  test('matches the integrity-verified Font Awesome 6.4.0 paths in icons.js byte-for-byte', () => {
    const doc = createFakeDocument();
    for (const name of PUBLIC_ICON_NAMES) {
      const pubSvg = createPublicIcon(name, { doc });
      const fullSvg = createIcon(name, { doc });
      assert.equal(pubSvg.namespace, SVG_NS, name);
      assert.equal(pubSvg.attributes['aria-hidden'], 'true', name);
      assert.equal(pubSvg.attributes.focusable, 'false', name);
      assert.equal(pubSvg.attributes.viewBox, fullSvg.attributes.viewBox, name);
      assert.equal(pubSvg.children.length, 1, name);
      assert.equal(pubSvg.children[0].attributes.fill, 'currentColor', name);
      assert.equal(pubSvg.children[0].attributes.d, fullSvg.children[0].attributes.d, name);
    }
  });

  test('appends extra class names and rejects unknown icons', () => {
    const doc = createFakeDocument();
    const svg = createPublicIcon('database', { doc, className: 'student-empty-icon' });
    assert.equal(svg.attributes.class, 'kt-icon student-empty-icon');
    assert.throws(() => createPublicIcon('users', { doc }), /Unknown public icon: users/);
  });
});
