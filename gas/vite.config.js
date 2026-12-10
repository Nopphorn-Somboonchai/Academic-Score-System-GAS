import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const nobleNotice = readFileSync(new URL('../node_modules/@noble/hashes/LICENSE', import.meta.url), 'utf8')
  .trimEnd().split(/\r?\n/).map(line => line ? '// ' + line : '//').join('\n');

export default defineConfig({
  build: {
    outDir: 'dist-gas',
    minify: false,
    lib: { entry: 'gas/runtime.js', name: 'GasPoc', formats: ['iife'], fileName: () => 'Code.gs' },
    rollupOptions: {
      output: {
        banner: nobleNotice,
        footer: 'function doPost(e) { return ContentService.createTextOutput(JSON.stringify(GasPoc.handle(e))).setMimeType(ContentService.MimeType.JSON); }',
      },
    },
  },
});
