import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';
import { parseAst } from 'vite';

// Siblings with the same React key: React leaves copies of them in the page on every update
// (Settings and the Assistant both had key={personId}, and Settings piled up).

/** The values a key can take, as source: `id ?? 'none'` can be `id`. */
function keyValues(node: any, src: string): string[] {
  if (node.type === 'ParenthesizedExpression') return keyValues(node.expression, src);
  if (node.type === 'LogicalExpression') return [...keyValues(node.left, src), ...keyValues(node.right, src)];
  if (node.type === 'ConditionalExpression') return [...keyValues(node.consequent, src), ...keyValues(node.alternate, src)];
  return [src.slice(node.start, node.end)];
}

/** The keyed elements a JSX child can render; a .map() makes its own list, so it isn't followed. */
function keyed(node: any, src: string): { name: string; key: string }[] {
  switch (node?.type) {
    case 'JSXExpressionContainer':
    case 'ParenthesizedExpression': return keyed(node.expression, src);
    case 'LogicalExpression': return [...keyed(node.left, src), ...keyed(node.right, src)];
    case 'ConditionalExpression': return [...keyed(node.consequent, src), ...keyed(node.alternate, src)];
    case 'JSXElement': {
      const attr = node.openingElement.attributes.find((a: any) => a.name?.name === 'key');
      const value = attr?.value?.expression ?? attr?.value;
      const name = src.slice(node.openingElement.name.start, node.openingElement.name.end);
      return value ? keyValues(value, src).map(key => ({ name, key })) : [];
    }
    default: return [];
  }
}

function clashes(src: string): string[] {
  const found: string[] = [];
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(visit);
    if (node.type === 'JSXElement' || node.type === 'JSXFragment') {
      const seen = new Map<string, string>();
      for (const child of node.children) {
        const here = new Map(keyed(child, src).map(k => [k.key, k.name])); // branches of one child never clash
        for (const [key, name] of here) {
          if (seen.has(key)) found.push(`${seen.get(key)} and ${name}: key ${key}`);
          seen.set(key, name);
        }
      }
    }
    Object.values(node).forEach(visit);
  };
  visit(parseAst(src, { lang: 'tsx' }).body);
  return found;
}

test('finds siblings that share a key', () => {
  assert.deepEqual(clashes('const x = <div>{a && <A key={id} />}<p />{b && (<B key={id} />)}</div>;'), ['A and B: key id']);
  assert.deepEqual(clashes('const x = <div>{a && <A key={id ?? "none"} />}{b && <B key={id} />}</div>;'), ['A and B: key id']);
  assert.deepEqual(clashes('const x = <div>{a && <A key={`a-${id}`} />}{b ? <B key={id} /> : <C key={id} />}</div>;'), []);
});

test('no siblings in the UI share a key', () => {
  const dir = 'src/renderer';
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.tsx'))) {
    assert.deepEqual(clashes(fs.readFileSync(`${dir}/${file}`, 'utf8')), [], file);
  }
});
