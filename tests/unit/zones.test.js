import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveRoute } from '../../src/router.js';
import { getRouteZone } from '../../src/components/zones.js';

// UI04-06b: spec §1.5 effect zones. P = public, T = teacher pages, W = score workbench.
const zoneOf = (path) => getRouteZone(resolveRoute(path));

describe('UI04-06b effect zones (spec §1.5)', () => {
  test('public pages and the 404 page are zone P', () => {
    for (const path of ['/', '/student', '/login', '/privacy', '/no-such-page']) {
      assert.equal(zoneOf(path), 'P', path);
    }
  });

  test('teacher pages other than score entry are zone T', () => {
    for (const path of [
      '/teacher',
      '/teacher/students',
      '/teacher/assessments',
      '/teacher/export',
      '/teacher/reports',
      '/teacher/settings',
    ]) {
      assert.equal(zoneOf(path), 'T', path);
    }
  });

  test('the score workbench is zone W', () => {
    assert.equal(zoneOf('/teacher/scores'), 'W');
  });

  test('a missing route falls back to P (no effects are lost on error pages)', () => {
    assert.equal(getRouteZone(null), 'P');
    assert.equal(getRouteZone(undefined), 'P');
  });
});
