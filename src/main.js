import 'bootstrap/dist/css/bootstrap.min.css';

const route = document.querySelector('#route');
const status = document.querySelector('#status');
let token;
let pending;
let navigation = 0;
let busy = false;

function show(data) {
  status.textContent = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
}

async function api(action, payload = {}) {
  if (!import.meta.env.DEV) throw new Error('LOCAL_API_ONLY');
  const result = await fetch(import.meta.env.BASE_URL + 'poc-api', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify({ version: 1, action, payload, token }),
    cache: 'no-store',
  });
  if (!result.ok) throw new Error('TRANSPORT_ERROR');
  const envelope = await result.json();
  if (envelope?.version !== 1 || typeof envelope.ok !== 'boolean' ||
      (envelope.ok ? !envelope.data || typeof envelope.data !== 'object' : typeof envelope.error?.code !== 'string')) {
    throw new Error('INVALID_RESPONSE');
  }
  if (!envelope.ok) throw new Error(envelope.error.code);
  return envelope.data;
}

async function run(action) {
  if (busy) return;
  busy = true;
  try {
    await action();
  } catch (error) {
    if (error.message === 'UNAUTHORIZED') {
      token = undefined;
      await render();
    }
    show(error.message);
  } finally {
    busy = false;
  }
}

const click = (id, handler) => document.querySelector('#' + id).addEventListener('click', () => run(handler));
function submit(id, handler) {
  document.querySelector('#' + id).addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    run(() => handler(new FormData(form), form));
  });
}

async function sendPending() {
  try {
    const result = await api('score.write', pending);
    pending = undefined;
    show(result);
  } catch (error) {
    if (['INVALID_PAYLOAD', 'VERSION_CONFLICT', 'DUPLICATE_OPERATION', 'RECEIPT_LIMIT'].includes(error.message)) {
      pending = undefined;
    }
    throw error;
  }
}

async function render() {
  const current = ++navigation;
  show('');
  route.replaceChildren();
  if (location.hash !== '#/admin') {
    route.innerHTML = `
      <h2>Student lookup</h2>
      <form id="lookup">
        <label for="studentId" class="form-label">Synthetic student ID</label>
        <input id="studentId" name="studentId" class="form-control mb-2" inputmode="numeric" pattern="[0-9]{4}" required>
        <button class="btn btn-primary">Look up score</button>
      </form>`;
    submit('lookup', async data => show(await api('student.lookup', { studentId: data.get('studentId') })));
    return;
  }

  const { adminView, loginView } = await import('./admin.js');
  if (current !== navigation) return;
  if (token) {
    try {
      await api('admin.session');
    } catch {
      token = undefined;
    }
  }
  if (current !== navigation) return;
  route.innerHTML = token ? adminView : loginView;
  if (!token) {
    submit('login', async (data, form) => {
      form.reset();
      const session = await api('admin.login', { password: data.get('password') });
      token = session.token;
      await render();
      show('Local session started');
    });
    return;
  }

  click('logout', async () => {
    await api('admin.logout');
    token = undefined;
    await render();
    show('Session ended');
  });
  click('portal-read', async () => show(await api('portal.get')));
  click('portal-on', async () => show(await api('portal.set', { enabled: true })));
  click('portal-off', async () => show(await api('portal.set', { enabled: false })));
  click('score-read', async () => show(await api('score.read')));
  click('retry', async () => pending ? sendPending() : show('No pending write'));
  submit('write', async data => {
    if (pending) return show('Retry the pending write first');
    const score = data.get('score');
    pending = { score: score === '' ? null : Number(score), expectedVersion: Number(data.get('version')),
      operationId: crypto.randomUUID() };
    await sendPending();
  });
}

click('api', async () => show(await api('app.info')));
window.addEventListener('hashchange', () => void render());
void render();
