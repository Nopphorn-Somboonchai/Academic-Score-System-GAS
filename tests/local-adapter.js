import { randomBytes } from 'node:crypto';
import { createAuth, initialAuth, passwordVerifier } from '../gas/auth.js';
import { createDispatcher, initialScore, initialSettings } from '../gas/dispatcher.js';

export function createLocalAdapter(password, now = Date.now) {
  const salt = randomBytes(16).toString('hex');
  let authState = initialAuth();
  let data = { settings: initialSettings(), score: initialScore(), receipts: [] };
  const store = {
    settings: () => structuredClone(data.settings),
    score: () => structuredClone(data.score),
    receipts: () => structuredClone(data.receipts),
    saveSettings: settings => { data = { ...data, settings }; },
    saveScore: score => { data = { ...data, score }; },
    commitScore: (score, receipts) => { data = { ...data, score, receipts }; },
  };
  const auth = createAuth({
    verifier: passwordVerifier(password, salt), salt, key: randomBytes(32).toString('hex'),
    read: () => authState,
    write: state => { authState = state; },
    now,
  });
  return { dispatch: createDispatcher({ store, auth }), store };
}
