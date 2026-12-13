import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { createSystemAdapter } from './tests/system-adapter.js';
import { denial } from './gas/application.js';

// Vercel serves the site from the domain root; GitHub Pages serves it under the repository name.
const base = process.env.VERCEL === '1' ? '/' : '/Academic-Score-System-GAS/';

const bootstrapNotice = {
  name: 'bootstrap-license-notice',
  apply: 'build',
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'LICENSE-bootstrap.txt',
      source: readFileSync(new URL('./node_modules/bootstrap/LICENSE', import.meta.url)),
    });
  },
};

function localApi(password) {
  return {
    name: 'local-synthetic-api',
    configureServer(server) {
      const dispatch = createSystemAdapter(password);
      server.middlewares.use(base + 'local-api', async (req, res) => {
        const sameOrigin = req.headers.origin === 'http://' + req.headers.host;
        if (req.method !== 'POST' || !sameOrigin || req.headers['sec-fetch-site'] !== 'same-origin') {
          res.writeHead(403).end();
          return;
        }
        let result = denial('INVALID_REQUEST');
        try {
          const chunks = [];
          let length = 0;
          for await (const chunk of req) {
            length += chunk.length;
            if (length > 2000000) break;
            chunks.push(chunk);
          }
          if (length <= 2000000) result = dispatch(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          // Return a typed denial without reflecting request data.
        }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify(result));
      });
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const enabled = command === 'serve' && mode === 'local-poc';
  const password = process.env.POC_PASSWORD;
  if (enabled && (!password || password.length > 128)) throw new Error('Set a disposable POC_PASSWORD.');
  return {
    base,
    server: { host: '127.0.0.1', cors: false },
    plugins: [bootstrapNotice, ...(enabled ? [localApi(password)] : [])],
  };
});
