// Transport configuration. Application actions run only against the local synthetic API
// (`npm run dev`, mode local-poc). A Pages build may call `app.info` on a configured Apps Script
// URL and nothing else until the Owner confirms the hosting policy (see HANDOFF.md).
// `import.meta.env` exists only under Vite; plain Node (unit tests) sees no transport at all.
const env = import.meta.env ?? {};
export const isLocal = env.DEV === true && env.MODE === 'local-poc';

const configuredUrl = env.VITE_GAS_TRANSPORT_URL ?? '';
export const transportUrl = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(configuredUrl)
  ? configuredUrl
  : '';

export const applicationEnabled = isLocal;
export const localEndpoint = (env.BASE_URL ?? '/') + 'local-api';
export const REQUEST_TIMEOUT_MS = 90_000;
