import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createChartTheme } from '../../src/components/chart-theme.js';

// Synthetic token values (dark theme from UI_UX_SPECIFICATION.md §1.2 / §1.14).
const DARK = {
  '--kt-text': '#e0e0e0',
  '--kt-text-muted': '#a3a3a3',
  '--kt-text-muted-rgb': '163, 163, 163',
  '--kt-border-subtle': 'rgba(255, 255, 255, 0.08)',
  '--kt-surface-raised': '#1a1a1a',
  '--kt-cyan': '#00f3ff',
  '--kt-cyan-rgb': '0, 243, 255',
  '--kt-green': '#00ff9d',
  '--kt-green-rgb': '0, 255, 157',
  '--kt-red': '#ff3333',
  '--kt-red-rgb': '255, 51, 51',
  '--kt-orange': '#ff9900',
  '--kt-orange-rgb': '255, 153, 0',
  '--kt-gold': '#ffd700',
  '--kt-gold-rgb': '255, 215, 0',
  '--kt-violet-text': '#c77dff',
  '--kt-violet-text-rgb': '199, 125, 255',
};
const reader = (tokens) => (name) => {
  if (!(name in tokens)) throw new Error(`unexpected token ${name}`);
  return tokens[name];
};

describe('UI04 chart theme from --kt-* tokens (spec §1.14)', () => {
  test('axis/legend text, grid lines, font and tooltip follow the active theme tokens', () => {
    const theme = createChartTheme(reader(DARK));
    assert.equal(theme.text, '#a3a3a3');
    assert.equal(theme.grid, 'rgba(255, 255, 255, 0.08)');
    assert.equal(theme.font.family, "'Sarabun', 'Inter', sans-serif");
    assert.equal(theme.font.size, 13);
    assert.deepEqual(theme.tooltip, { background: '#1a1a1a', border: '#00f3ff', text: '#e0e0e0' });
  });

  test('main bar is cyan at 35% fill with a solid border', () => {
    const theme = createChartTheme(reader(DARK));
    assert.deepEqual(theme.primary, { background: 'rgba(0, 243, 255, 0.35)', border: '#00f3ff' });
  });

  test('status palette keeps the original 7-status meaning order', () => {
    const theme = createChartTheme(reader(DARK));
    assert.deepEqual(theme.status.border, ['#00ff9d', '#00f3ff', '#ff3333', '#ff9900', '#a3a3a3', '#ffd700', '#c77dff']);
    assert.equal(theme.status.background[0], 'rgba(0, 255, 157, 0.35)');
    assert.equal(theme.status.background[6], 'rgba(199, 125, 255, 0.35)');
  });

  test('bar chart options apply the theme to legend, ticks, grid and tooltip', () => {
    const theme = createChartTheme(reader(DARK));
    const options = theme.barOptions({ yTicks: { precision: 0 } });
    assert.equal(options.animation, false);
    assert.equal(options.plugins.legend.labels.color, '#a3a3a3');
    assert.equal(options.scales.x.ticks.color, '#a3a3a3');
    assert.equal(options.scales.y.grid.color, 'rgba(255, 255, 255, 0.08)');
    assert.equal(options.scales.y.beginAtZero, true);
    assert.equal(options.scales.y.ticks.precision, 0);
    assert.equal(options.plugins.tooltip.backgroundColor, '#1a1a1a');
  });
});
