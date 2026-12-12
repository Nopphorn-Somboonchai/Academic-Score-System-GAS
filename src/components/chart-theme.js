// Chart.js theme built from the active --kt-* design tokens (D022, UI_UX_SPECIFICATION.md §1.14).
// Pure: the caller passes a token reader, so the theme follows dark or light mode at render time.

const FILL_ALPHA = 0.35;
// Original 7-status order: graded, pending, missing, absent, exempt, resubmit, unpublished.
const STATUS_TOKENS = ['green', 'cyan', 'red', 'orange', 'text-muted', 'gold', 'violet-text'];

export function readCssToken(name, el = globalThis.document?.documentElement) {
  if (!el || typeof globalThis.getComputedStyle !== 'function') return '';
  return globalThis.getComputedStyle(el).getPropertyValue(name).trim();
}

export function createChartTheme(readToken = readCssToken) {
  const solid = (token) => readToken(`--kt-${token}`);
  const fill = (token) => `rgba(${readToken(`--kt-${token}-rgb`)}, ${FILL_ALPHA})`;
  const text = solid('text-muted');
  const grid = solid('border-subtle');
  const font = { family: "'Sarabun', 'Inter', sans-serif", size: 13 };
  const tooltip = { background: solid('surface-raised'), border: solid('cyan'), text: solid('text') };

  return {
    text,
    grid,
    font,
    tooltip,
    primary: { background: fill('cyan'), border: solid('cyan') },
    status: {
      background: STATUS_TOKENS.map(fill),
      border: STATUS_TOKENS.map(solid),
    },
    barOptions({ yTicks = {} } = {}) {
      const axis = { ticks: { color: text, font }, grid: { color: grid }, border: { color: grid } };
      return {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: {
          legend: { labels: { color: text, font } },
          tooltip: {
            backgroundColor: tooltip.background,
            borderColor: tooltip.border,
            borderWidth: 1,
            titleColor: tooltip.text,
            bodyColor: tooltip.text,
          },
        },
        scales: {
          x: axis,
          y: { ...axis, beginAtZero: true, ticks: { ...axis.ticks, ...yTicks } },
        },
      };
    },
  };
}
