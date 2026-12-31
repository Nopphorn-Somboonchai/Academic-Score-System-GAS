import { hmac } from '@noble/hashes/hmac.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';

const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const bytes = value => Uint8Array.from(value.match(/../g), pair => Number.parseInt(pair, 16));
// ASCII escapes provide a deterministic, injective encoding without GAS TextEncoder.
const encoded = value => Uint8Array.from(JSON.stringify(value).replace(/[^\x00-\x7f]/g,
  char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0')), char => char.charCodeAt(0));

export function passwordVerifier(password, salt) {
  return hex(pbkdf2(sha256, encoded(password), bytes(salt), { c: 600_000, dkLen: 32 }));
}

function matches(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

export const initialAuth = () => ({ failures: 0, blockedUntil: 0, counter: 0, session: null });
// Fixed lifetime from login (GAS-OD20): covers a school day of offline score entry.
const SESSION_MS = 10 * 60 * 60_000;
const tokenPattern = /^[a-f0-9]{64}$/;

export function createAuth({ verifier, salt, key, read, write, now = Date.now }) {
  const digest = token => hex(sha256(encoded(token)));
  return {
    valid(token) {
      if (typeof token !== 'string' || !tokenPattern.test(token)) return false;
      const session = read().session;
      return Boolean(session && session.expiresAt > now() && matches(digest(token), session.digest));
    },
    login(password) {
      if (!tokenPattern.test(verifier) || !/^[a-f0-9]{32}$/.test(salt) || !tokenPattern.test(key)) {
        return { error: 'UNAVAILABLE' };
      }
      const state = read();
      if (state.blockedUntil > now()) return { error: 'COOLDOWN' };
      if (!matches(passwordVerifier(password, salt), verifier)) {
        const failures = state.failures + 1;
        write({ ...state, failures: failures >= 3 ? 0 : failures, blockedUntil: failures >= 3 ? now() + 30_000 : 0 });
        return { error: 'INVALID_CREDENTIALS' };
      }
      if (!Number.isSafeInteger(state.counter) || state.counter < 0 || state.counter >= Number.MAX_SAFE_INTEGER) {
        return { error: 'UNAVAILABLE' };
      }
      const counter = state.counter + 1;
      const token = hex(hmac(sha256, bytes(key), encoded('gas-poc-session:' + counter)));
      const expiresAt = now() + SESSION_MS;
      write({ failures: 0, blockedUntil: 0, counter, session: { digest: digest(token), expiresAt } });
      return { token, expiresAt };
    },
    logout() {
      write({ ...read(), session: null });
    },
  };
}
