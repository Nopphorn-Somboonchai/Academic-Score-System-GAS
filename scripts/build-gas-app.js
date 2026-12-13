import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'vite';
import { protectHtmlServiceScript } from './html-service-script.js';

// HTML Service serves the document and supplies the RPC bridge. It has no Vite asset directory.
const mode = 'gas-app';
const client = await build({
  mode,
  base: '/',
  build: {
    write: false,
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    modulePreload: false,
    rolldownOptions: {
      // The preload helper has no external chunks to resolve in this build.
      transform: { define: { 'import.meta': '{}' } },
      output: { format: 'iife', codeSplitting: false },
    },
  },
});
const files = client.output;
const html = files.find(file => file.fileName === 'index.html');
const scripts = files.filter(file => file.type === 'chunk');
const styles = files.filter(file => file.fileName.endsWith('.css'));
if (!html || scripts.length !== 1 || styles.length !== 1 ||
    scripts[0].imports.length || scripts[0].dynamicImports.length ||
    files.some(file => file !== html && file !== scripts[0] && file !== styles[0] &&
      file.fileName !== 'LICENSE-bootstrap.txt')) {
  throw new Error('HTML Service requires one self-contained document');
}

const scriptTag = /<script\b[^>]*\bsrc="[^"]+"[^>]*><\/script>/;
const styleTag = /<link\b[^>]*\brel="stylesheet"[^>]*>/;
const index = String(html.source);
if (!scriptTag.test(index) || !styleTag.test(index) || !index.includes('</body>')) {
  throw new Error('Could not find the frontend entry script and stylesheet in the generated HTML');
}

const bootstrap = await readFile(new URL('../node_modules/bootstrap/LICENSE', import.meta.url), 'utf8');
const script = protectHtmlServiceScript(scripts[0].code);
const document = index
  .replace(scriptTag, '')
  .replace(styleTag, () => '<style>\n' + String(styles[0].source).replace(/<\/style/gi, '<\\/style') + '\n</style>')
  .replace('</body>', () =>
    '<!-- Bootstrap license\n' + bootstrap.replaceAll('--', '- -') + '-->\n' +
    '<script>\n' + script + '\n</script>\n</body>');

await build({ configFile: 'gas/vite.config.js', mode });
await writeFile(join('dist-gas-app', 'Application.html'), document);
