export const loginView = `
  <h2>Admin sign-in</h2>
  <form id="login" class="mb-3">
    <label for="password" class="form-label">Disposable password</label>
    <input id="password" name="password" type="password" maxlength="128" class="form-control mb-2" required>
    <button class="btn btn-primary">Start session</button>
  </form>`;

export const adminView = `
  <h2>Admin test</h2>
  <div class="d-flex flex-wrap gap-2 mb-3">
    <button class="btn btn-outline-secondary" id="logout">End session</button>
    <button class="btn btn-outline-primary" id="portal-read">Read Portal state</button>
    <button class="btn btn-outline-primary" id="portal-on">Open Portal</button>
    <button class="btn btn-outline-primary" id="portal-off">Close Portal</button>
    <button class="btn btn-outline-primary" id="score-read">Read score</button>
  </div>
  <form id="write" class="mb-3">
    <label for="score" class="form-label">Score (blank clears it)</label>
    <input id="score" name="score" type="number" min="0" max="100" step="any" class="form-control mb-2">
    <label for="version" class="form-label">Expected score version</label>
    <input id="version" name="version" type="number" min="0" step="1" class="form-control mb-2" required>
    <button class="btn btn-primary">Write score</button>
    <button class="btn btn-outline-secondary" id="retry" type="button">Retry pending write</button>
  </form>`;
