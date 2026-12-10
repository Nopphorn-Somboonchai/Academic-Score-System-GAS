# Project state

GAS-01 only. FND-04 and Gate C are closed and accepted. The initial local commit on main is 1cb9760bb8aaf2a14864342814dd62222a2af48f. Target root H:/06-Projects/Academic-Score-System-GAS. Origin https://github.com/Nopphorn-Somboonchai/Academic-Score-System-GAS.git. The 43 approved decisions remain in DECISIONS.md.

## Coordinated FND-05 and FND-06

The local release preparation adds the full Bootstrap MIT license as dist/LICENSE-bootstrap.txt, embeds the full noble MIT license in dist-gas/Code.gs, and provides a main-only, manually dispatched Pages workflow using pinned GitHub Actions. The finalization changes await approval for a local commit. The initial commit records a non-masked email in both author and committer fields. The Owner must decide whether to expose that metadata before granting the public push. Later commits cannot remove it from the preserved initial commit.

Both builds and the Edge browser test passed in this turn. The emitted notices were compared against the installed license files. Code.gs loads and exposes doPost in a local Node VM. GitHub Actions execution and all live deployment checks are pending. The accepted FND-04 evidence remains Node 6/6 and npm audit reporting 0 known vulnerabilities at review time.

The remaining entries in [HANDOFF.md](HANDOFF.md) cover a single synthetic workstream. Explicit approvals still apply to the follow-up commit, push, creation of Google test resources, deployment of the GAS test web app, deployment of the Pages test artifact, and GAS-01 acceptance.

Hosting policy remains unresolved for passwords, sessions and real educational records. Pages-origin CORS, GAS access mode, PBKDF2 cost, shared lock impact, token lifecycle in GAS, deployed authentication and Sheets atomicity remain unverified. Direct synthetic GAS testing and credential-free Pages transport have separate evidence value.
