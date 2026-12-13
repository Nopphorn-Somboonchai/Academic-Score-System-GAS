// Pages has only the connectivity probe. The HTML Service build uses its own RPC bridge.
// The Vercel production build opens the full application only when VITE_FULL_APP is 'true'
// and the transport URL passes the check below; any other build stays transport-only.
// `import.meta.env` exists only under Vite; plain Node (unit tests) sees no transport at all.
const env = import.meta.env ?? {};
export const isLocal = env.DEV === true && env.MODE === 'local-poc';
export const isGasApp = env.PROD === true && env.MODE === 'gas-app';

const configuredUrl = isGasApp ? '' : env.VITE_GAS_TRANSPORT_URL ?? '';
export const transportUrl = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(configuredUrl)
  ? configuredUrl
  : '';

const isWebApp = env.PROD === true && !isGasApp && env.VITE_FULL_APP === 'true' && transportUrl !== '';
export const applicationEnabled = isLocal || isGasApp || isWebApp;
export const localEndpoint = (env.BASE_URL ?? '/') + 'local-api';
export const REQUEST_TIMEOUT_MS = 90_000;
