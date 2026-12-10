import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const nobleNotice = readFileSync(new URL('../node_modules/@noble/hashes/LICENSE', import.meta.url), 'utf8')
  .trimEnd().split(/\r?\n/).map(line => line ? '// ' + line : '//').join('\n');

export default defineConfig({
  plugins: [{
    name: 'apps-script-manifest',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'appsscript.json',
        source: readFileSync(new URL('./appsscript.json', import.meta.url)),
      });
    },
  }],
  build: {
    target: 'es2019',
    outDir: 'dist-gas',
    minify: false,
    lib: { entry: 'gas/server.js', name: 'AcademicScores', formats: ['iife'], fileName: () => 'Code.gs' },
    rollupOptions: {
      output: {
        banner: nobleNotice,
        footer: 'function initializeDatabase() { AcademicScores.initialize(); } function runSyntheticDiagnostics() { AcademicScores.diagnostics(); } function doPost(e) { return ContentService.createTextOutput(JSON.stringify(AcademicScores.handle(e))).setMimeType(ContentService.MimeType.JSON); }',
      },
    },
  },
});
