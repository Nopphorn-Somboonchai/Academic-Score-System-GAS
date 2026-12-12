// In-memory cache of `admin.data`. Teacher pages read from here instead of calling the server on
// every page change; mutations update the cached rows with the version the server assigns
// (version + 1), and a version conflict reloads everything from the server.
import { call, onConflict, setRevision } from './client.js';

export const TABS = Object.freeze(['Settings', 'Courses', 'Classrooms', 'Students', 'Chapters', 'Assessments',
  'Scores', 'GradingPolicy', 'ExportPresets']);

let data = null;
let loading = null;
const listeners = new Set();

function notify() {
  for (const listener of listeners) listener(data);
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const isLoaded = () => data !== null;

export async function ensureLoaded({ force = false } = {}) {
  if (data && !force) return data;
  if (loading) return loading;
  loading = call('admin.data', {})
    .then(result => {
      data = Object.fromEntries(TABS.map(tab => [tab, Array.isArray(result[tab]) ? result[tab] : []]));
      setRevision(data.Settings[0]?.version ?? 0);
      notify();
      return data;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

export function clear() {
  data = null;
  notify();
}

export function rows(tab) {
  return data?.[tab] ?? [];
}

export function find(tab, id) {
  return rows(tab).find(row => row.id === id) ?? null;
}

export function settings() {
  return data?.Settings[0] ?? null;
}

export function upsert(tab, row) {
  if (!data) return;
  const list = data[tab];
  const index = list.findIndex(item => item.id === row.id);
  data[tab] = index === -1 ? [...list, row] : list.map((item, i) => (i === index ? row : item));
  notify();
}

export function remove(tab, id) {
  if (!data) return;
  data[tab] = data[tab].filter(row => row.id !== id);
  notify();
}

export function replaceRows(tab, changed) {
  if (!data || !changed.length) return;
  const byId = new Map(changed.map(row => [row.id, row]));
  const existing = new Set(data[tab].map(row => row.id));
  data[tab] = [...data[tab].map(row => byId.get(row.id) ?? row), ...changed.filter(row => !existing.has(row.id))];
  notify();
}

export function updateSettings(patch) {
  if (!data) return;
  data.Settings = [{ ...data.Settings[0], ...patch }];
  notify();
}

onConflict(() => {
  if (data) ensureLoaded({ force: true }).catch(() => {});
});
