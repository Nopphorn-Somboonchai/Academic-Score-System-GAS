import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const nobleNotice = readFileSync(new URL('../node_modules/@noble/hashes/LICENSE', import.meta.url), 'utf8')
  .trimEnd().split(/\r?\n/).map(line => line ? '// ' + line : '//').join('\n');

const apiFooter = `
function initializeDatabase() { AcademicScores.initialize(); }
function runSyntheticDiagnostics() { AcademicScores.diagnostics(); }
function doPost(e) {
  return ContentService.createTextOutput(JSON.stringify(AcademicScores.handle(e)))
    .setMimeType(ContentService.MimeType.JSON);
}`;
const stagingFooter = `
function doGet() { return AcademicScores.showEnvironment(); }
function checkStaging() { return AcademicScores.checkEnvironment(); }`;

export default defineConfig(({ mode }) => {
  const staging = mode === 'staging';
  const manifestFile = new URL('./appsscript.json', import.meta.url);
  const manifestSource = readFileSync(manifestFile, 'utf8');
  const manifest = JSON.parse(manifestSource);
  if (staging) {
    manifest.oauthScopes = ['https://www.googleapis.com/auth/spreadsheets.readonly'];
    manifest.webapp = { access: 'MYSELF', executeAs: 'USER_DEPLOYING' };
  }

  return {
    plugins: [{
      name: 'apps-script-manifest',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'appsscript.json',
          source: staging ? JSON.stringify(manifest, null, 2) + '\n' : manifestSource,
        });
        if (staging) {
          this.emitFile({
            type: 'asset',
            fileName: 'Environment.html',
            source: readFileSync(new URL('./Environment.html', import.meta.url)),
          });
        }
      },
    }],
    build: {
      target: 'es2019',
      outDir: staging ? 'dist-gas-staging' : 'dist-gas',
      minify: false,
      lib: {
        entry: staging ? 'gas/staging.js' : 'gas/server.js',
        name: 'AcademicScores',
        formats: ['iife'],
        fileName: () => 'Code.gs',
      },
      rollupOptions: {
        output: {
          banner: nobleNotice,
          footer: staging ? stagingFooter : apiFooter,
        },
      },
    },
  };
});
