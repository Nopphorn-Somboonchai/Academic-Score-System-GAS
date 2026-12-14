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
const applicationFooter = `
function doGet() { return AcademicScores.showApplication(); }
function dispatchApplication(request) { return AcademicScores.dispatchApplication(request); }`;

export default defineConfig(({ mode }) => {
  const staging = mode === 'staging';
  const application = mode === 'gas-app';
  const manifestFile = new URL('./appsscript.json', import.meta.url);
  const manifestSource = readFileSync(manifestFile, 'utf8');
  const manifest = JSON.parse(manifestSource);
  if (staging || application) {
    manifest.webapp = { access: 'MYSELF', executeAs: 'USER_DEPLOYING' };
  }
  if (staging) manifest.oauthScopes = ['https://www.googleapis.com/auth/spreadsheets.readonly'];

  return {
    // The web app icons in public/ belong to the frontend build, not the Apps Script bundles.
    publicDir: false,
    plugins: [{
      name: 'apps-script-manifest',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'appsscript.json',
          source: staging || application ? JSON.stringify(manifest, null, 2) + '\n' : manifestSource,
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
      outDir: application ? 'dist-gas-app' : staging ? 'dist-gas-staging' : 'dist-gas',
      minify: false,
      lib: {
        entry: application ? 'gas/full-app.js' : staging ? 'gas/staging.js' : 'gas/server.js',
        name: 'AcademicScores',
        formats: ['iife'],
        fileName: () => 'Code.gs',
      },
      rollupOptions: {
        output: {
          banner: nobleNotice,
          footer: application ? applicationFooter : staging ? stagingFooter : apiFooter,
        },
      },
    },
  };
});
