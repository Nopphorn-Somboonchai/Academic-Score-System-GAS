// In-memory store with the same contract as the Sheets store (read, recent, commit).
export function createMemoryStore(initial) {
  let state = structuredClone(initial);
  return {
    read: names => structuredClone(Object.fromEntries(names.map(tab => [tab, state[tab]]))),
    recent: (tab, count) => structuredClone(state[tab].slice(-count)),
    commit(before, after, appended = {}) {
      const next = { ...state, ...structuredClone(after) };
      for (const [tab, rows] of Object.entries(appended)) next[tab] = [...state[tab], ...structuredClone(rows)];
      state = next;
    },
    state: () => state,
    replace: value => { state = structuredClone(value); },
  };
}
