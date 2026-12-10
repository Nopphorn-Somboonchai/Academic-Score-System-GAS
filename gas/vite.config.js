import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist-gas',
    minify: false,
    lib: { entry: 'gas/runtime.js', name: 'GasPoc', formats: ['iife'], fileName: () => 'Code.gs' },
    rollupOptions: {
      output: {
        footer: 'function doPost(e) { return ContentService.createTextOutput(JSON.stringify(GasPoc.handle(e))).setMimeType(ContentService.MimeType.JSON); }',
      },
    },
  },
});
