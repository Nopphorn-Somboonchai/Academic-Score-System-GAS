import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ICON_NAMES, createIcon } from '../../src/components/icons.js';

// Minimal DOM stand-in: records what createIcon builds through createElementNS.
function createFakeDocument() {
  const calls = [];
  const makeNode = (namespace, tagName) => {
    const node = {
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
    };
    return node;
  };
  return {
    calls,
    createElementNS(namespace, tagName) {
      calls.push(tagName);
      return makeNode(namespace, tagName);
    },
  };
}

const SVG_NS = 'http://www.w3.org/2000/svg';

describe('UI03-05 icon subset (Font Awesome Free 6.4.0, D022)', () => {
  test('exposes exactly the approved inventory from UI02 proposal §4 (excluding optional brand icon)', () => {
    assert.deepEqual([...ICON_NAMES].sort(), [
      'bars',
      'bullhorn',
      'chart-column',
      'circle-check',
      'circle-info',
      'circle-xmark',
      'database',
      'eye',
      'eye-slash',
      'file-export',
      'floppy-disk',
      'gear',
      'list-check',
      'lock',
      'magnifying-glass',
      'plus',
      'right-from-bracket',
      'rotate-right',
      'shield-halved',
      'table-cells',
      'triangle-exclamation',
      'users',
      'xmark',
    ]);
  });

  test('builds a decorative SVG hidden from assistive technology', () => {
    const doc = createFakeDocument();
    const svg = createIcon('bars', { doc });
    assert.equal(svg.namespace, SVG_NS);
    assert.equal(svg.tagName, 'svg');
    assert.equal(svg.attributes['aria-hidden'], 'true');
    assert.equal(svg.attributes.focusable, 'false');
    assert.equal(svg.attributes.width, '1em');
    assert.equal(svg.attributes.height, '1em');
    assert.equal(svg.attributes.class, 'kt-icon');
  });

  test('uses the Font Awesome canvas size and a currentColor path', () => {
    const doc = createFakeDocument();
    // fa-bars is 448×512 and fa-users is 640×512 in Font Awesome 6.
    assert.equal(createIcon('bars', { doc }).attributes.viewBox, '0 0 448 512');
    const users = createIcon('users', { doc });
    assert.equal(users.attributes.viewBox, '0 0 640 512');
    assert.equal(users.children.length, 1);
    const path = users.children[0];
    assert.equal(path.namespace, SVG_NS);
    assert.equal(path.tagName, 'path');
    assert.equal(path.attributes.fill, 'currentColor');
    assert.match(path.attributes.d, /^M[\d.\s-]/);
  });

  test('appends an extra class without dropping the base class', () => {
    const svg = createIcon('lock', { doc: createFakeDocument(), className: 'kt-icon--lg' });
    assert.equal(svg.attributes.class, 'kt-icon kt-icon--lg');
  });

  test('rejects names outside the approved subset', () => {
    assert.throws(() => createIcon('microchip', { doc: createFakeDocument() }), /Unknown icon: microchip/);
  });
});
