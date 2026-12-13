import { parseAst } from 'vite';

function templateElements(source) {
  const elements = [];
  const tagged = new Set();
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'TaggedTemplateExpression') tagged.add(node.quasi);
    if (node.type === 'TemplateLiteral') {
      for (const element of node.quasis) elements.push({ element, tagged: tagged.has(node) });
    }
    for (const child of Object.values(node)) visit(child);
  }
  visit(parseAst(source));
  return elements.sort((a, b) => a.element.start - b.element.start);
}

export function protectHtmlServiceScript(source) {
  if (/<\/script/i.test(source)) throw new Error('Inline JavaScript contains an HTML script terminator');

  const original = templateElements(source);
  const parts = [];
  let offset = 0;
  for (const { element, tagged } of original) {
    const { start, end } = element;
    const raw = source.slice(start, end);
    if (!raw.includes('//')) continue;

    // HtmlService can cut a line at // inside a backtick literal (Google issue 510815052).
    // The second slash is never preceded by an escape. Tags observe raw spelling, so fail
    // the build if a dependency introduces a tagged template that requires this workaround.
    if (tagged) throw new Error('HTML Service cannot safely embed a tagged template containing //');
    parts.push(source.slice(offset, start), raw.replace(/\/\//g, '/\\x2f'));
    offset = end;
  }
  parts.push(source.slice(offset));
  const result = parts.join('');
  const rewritten = templateElements(result);
  if (rewritten.length !== original.length || rewritten.some(({ element }, i) =>
    element.value.raw.includes('//') || element.value.cooked !== original[i].element.value.cooked)) {
    throw new Error('HTML Service template protection changed the decoded JavaScript or left a slash pair');
  }
  return result;
}
