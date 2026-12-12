// Effect zones (spec §1.5, UI04-06b). Set as data-zone on #app so CSS alone decides the effects:
// P = public pages (gradient, glass header and cards, text glow), T = teacher pages (gradient,
// glass header only, solid cards), W = score workbench (solid, no glow/blur/lift/animation).
export const ZONES = Object.freeze({ PUBLIC: 'P', TEACHER: 'T', WORKBENCH: 'W' });

const WORKBENCH_ROUTE_IDS = new Set(['teacher-scores']);

export function getRouteZone(route) {
  if (!route || route.found === false || route.access !== 'teacher') {
    return ZONES.PUBLIC;
  }
  return WORKBENCH_ROUTE_IDS.has(route.id) ? ZONES.WORKBENCH : ZONES.TEACHER;
}
