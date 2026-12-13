import assert from 'node:assert/strict';
import test from 'node:test';
import { Script } from 'node:vm';
import { protectHtmlServiceScript } from '../../scripts/html-service-script.js';

test('HtmlService line truncation breaks raw URL templates and the protected script preserves their values', () => {
  const source = [
    'const path = "path";',
    'const namespaces = [`http://www.w3.org/2000/svg`,',
    '`http://www.w3.org/1999/xlink`,',
    '`http://purl.org/${path}/1.1/`];',
    'JSON.stringify(namespaces);',
  ].join('\n');
  // Model the observed VM18 suffix loss at an HTTP URL inside each fixture template.
  const truncate = script => script.replace(/(http:)\/\/[^\n]*/g, '$1');
  assert.throws(() => new Script(truncate(source)), SyntaxError);

  const protectedScript = protectHtmlServiceScript(source);
  assert.equal(truncate(protectedScript), protectedScript);
  assert.equal(new Script(protectedScript).runInNewContext(), new Script(source).runInNewContext());
});

test('the rewrite is limited to untagged template text, with nested templates and escapes preserved', () => {
  const source = [
    'const unicode = "ไทย";',
    'const value = `escaped \\// and /// with ${`http://nested`}`;',
    'JSON.stringify([unicode, value, "http://quoted", /a\\/\\/b/.source]); // unchanged',
  ].join('\n');
  const result = protectHtmlServiceScript(source);
  assert.notEqual(result, source);
  assert.ok(result.includes('"http://quoted"'));
  assert.ok(result.includes('// unchanged'));
  assert.equal(new Script(result).runInNewContext(), new Script(source).runInNewContext());
  assert.throws(() => protectHtmlServiceScript('tag`http://raw`;'), /tagged template/);
});
