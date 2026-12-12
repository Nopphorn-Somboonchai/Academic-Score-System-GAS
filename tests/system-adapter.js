import { randomBytes } from 'node:crypto';
import { createApplication } from '../gas/application.js';
import { createAuth, initialAuth, passwordVerifier } from '../gas/auth.js';
import { createMemoryStore } from './memory-store.js';
import { syntheticDatabase } from './synthetic-seed.js';

// Local synthetic API used by `npm run dev` and the browser tests. SEED_FILL=full grades every cell.
export function createSystemAdapter(password, { fill = process.env.SEED_FILL === 'full' ? 'full' : 'demo' } = {}) {
  const salt = randomBytes(16).toString('hex');
  let authState = initialAuth();
  const auth = createAuth({
    verifier: passwordVerifier(password, salt), salt, key: randomBytes(32).toString('hex'),
    read: () => authState, write: state => { authState = state; },
  });
  const store = createMemoryStore(syntheticDatabase({ fill }));
  return createApplication({ auth, store });
}
