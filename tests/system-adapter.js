import { randomBytes } from 'node:crypto';
import { createApplication } from '../gas/application.js';
import { createAuth, initialAuth, passwordVerifier } from '../gas/auth.js';
import { createSyntheticSheetStore } from './fake-sheets-service.js';
import { createMemoryStore } from './memory-store.js';
import { syntheticDatabase } from './synthetic-seed.js';

// Local synthetic API used by `npm run dev` and the browser tests. SEED_FILL=full grades every cell.
// SYNTHETIC_STORE=sheets runs the production Sheets adapter (gas/database.js) on an in-memory Sheets fake.
export function createSystemAdapter(password, {
  fill = process.env.SEED_FILL === 'full' ? 'full' : 'demo',
  storage = process.env.SYNTHETIC_STORE === 'sheets' ? 'sheets' : 'memory',
} = {}) {
  const salt = randomBytes(16).toString('hex');
  let authState = initialAuth();
  const auth = createAuth({
    verifier: passwordVerifier(password, salt), salt, key: randomBytes(32).toString('hex'),
    read: () => authState, write: state => { authState = state; },
  });
  const database = syntheticDatabase({ fill });
  const store = storage === 'sheets' ? createSyntheticSheetStore(database) : createMemoryStore(database);
  return createApplication({ auth, store });
}
