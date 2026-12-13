import assert from 'node:assert/strict';
import test from 'node:test';
import { requestViaHtmlService } from '../../src/api/client.js';

function runner(dispatch) {
  let failure;
  let success;
  return {
    withSuccessHandler(handler) { success = handler; return this; },
    withFailureHandler(handler) { failure = handler; return this; },
    dispatchApplication(body) { dispatch(body, success, failure); },
  };
}

test('HTML Service sends the serialized API envelope and maps RPC failure to NETWORK', async () => {
  const body = '{"version":1,"action":"app.info","payload":{}}';
  const result = { version: 1, ok: true, data: { apiVersion: 1 } };
  assert.equal(await requestViaHtmlService(runner((received, done) => {
    assert.equal(received, body);
    done(result);
  }), body), result);
  await assert.rejects(requestViaHtmlService(runner((_body, _done, fail) => {
    fail(new Error('private server details'));
  }), body), { code: 'NETWORK' });
  await assert.rejects(requestViaHtmlService(undefined, body), { code: 'NETWORK' });
});

test('HTML Service reports a timeout even if Apps Script completes later', async () => {
  let complete;
  const request = requestViaHtmlService(runner((_body, done) => { complete = done; }), '{}', 5);
  await assert.rejects(request, { code: 'TIMEOUT' });
  complete({ version: 1, ok: true, data: {} });
  await assert.rejects(request, { code: 'TIMEOUT' });
});
