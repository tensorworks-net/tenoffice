// HTML as text, from the same elements that xml.ts builds.
import { entryOf } from '../entries.ts';
import { xml, type XmlNode } from '../package/xml.ts';
import { VOID } from './parse.ts';

export const html = xml;

const VERBATIM = new Set(['style', 'script']);

export function writeHtml(node: XmlNode): string {
  const out: string[] = [];
  write(node, out);
  return out.join('');
}

function write(node: XmlNode, out: string[]): void {
  if (typeof node === 'string') { out.push(escapeHtml(node)); return; }
  if ('raw' in node) { out.push(node.raw); return; }
  let tag = `<${node.name}`;
  for (const name in node.attributes) {
    const value = entryOf(node.attributes, name)!;
    tag += value === '' && name !== 'alt' && name !== 'value' ? ` ${name}` : ` ${name}="${escapeHtml(value).replaceAll('"', '&quot;')}"`;
  }
  out.push(`${tag}>`);
  if (VOID.has(node.name)) return;
  if (VERBATIM.has(node.name)) out.push(...node.children.map((child) => (typeof child === 'string' ? child.replace(/<(?=\/)/g, '<\\') : '')));
  else for (const child of node.children) write(child, out);
  out.push(`</${node.name}>`);
}

export const escapeHtml = (text: string): string =>
  text.replace(/[&<>\u00a0\0-\x08\x0b\x0c\x0e-\x1f]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '\u00a0' ? '&nbsp;' : ''));
