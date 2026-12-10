# Academic Score System GAS

GAS-01 local proof of concept for GitHub Pages and Apps Script. Use disposable credentials and synthetic data only. The local server starts with the Portal OFF and a single active student, ID 0007, with score 0. Restarting resets local data.

## Run locally on Windows

Use Node 24 and npm. Run the following PowerShell commands from the project root.

```powershell
npm.cmd ci --ignore-scripts
$env:POC_PASSWORD = Read-Host 'Disposable local PoC password' -MaskInput
try { npm.cmd run dev } finally { Remove-Item Env:POC_PASSWORD }
```

Open the loopback URL printed by Vite at /Academic-Score-System-GAS/. Use the Student and Admin tabs to test lookup and session controls. In Admin, read the score to obtain its expected version. A blank write stores null. Use Retry pending write if a request loses its response. An identical retry returns the original receipt and a conflicting reuse of the same operation ID is denied.

Run npm.cmd test, npm.cmd run test:browser, npm.cmd run build, and npm.cmd run build:gas. The browser check uses an installed Microsoft Edge and a disposable password generated in memory.

## Runtime boundary

The browser uses an in-memory adapter over loopback. The static build has local API calls disabled and the GAS build emits a separate Code.gs. The manifest remains under gas/. Future authorization is required to configure a private synthetic spreadsheet and a separate Apps Script project. No live compatibility evidence exists for Pages-origin redirects/CORS, GAS auth performance or Sheets writes.

The GAS adapter expects fixed synthetic Settings, Scores and AuditLogs tabs. A single Sheets batch updates the score/version and receipt together. Application writes and lookups share a script lock, and lookup rechecks the authoritative gate/version before authorizing release. The lock assumes this script is the sole writer to the synthetic ranges. A response authorized before closure can still arrive afterward. The PoC caps receipts at 100 operations.

Authentication uses PBKDF2-HMAC-SHA-256 with 600,000 iterations and a fresh 16-byte random salt. GAS configuration requires a separately provisioned 32-byte cryptographically random key and a persisted counter under the script lock. Tokens are HMAC outputs, and only their digests are persisted. Keep that counter and key together and rotate the key if the counter is ever reset. The PoC permits one Admin session for 15 minutes and pauses attempts for 30 seconds after three failures. Benchmark verifier cost and lock behavior on authorized GAS resources before claiming runtime suitability. Real credentials and real student-record delivery remain blocked by the unresolved Pages policy question.

Credit: © Since 2026 PHYSICS M.6 · By Mr. Nopphorn Somboonchai
