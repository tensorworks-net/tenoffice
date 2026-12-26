// HTML as text, from the same elements that xml.ts builds. It must do no harm in a page, whatever the document says: links that
// would run something are left out here, for all who write HTML, and text that goes into CSS comes through `cssString`.
import { entryOf } from '../entries.ts';
import { safeLink, safeSource } from '../links.ts';
import { append } from '../lists.ts';
import { xml, type XmlNode } from '../package/xml.ts';
import { joined } from '../text/joined.ts';
import { VOID } from './parse.ts';

export const html = xml;

const VERBATIM = new Set(['style', 'script']);

export function writeHtml(node: XmlNode): string {
  const out: string[] = [];
  write(node, out);
  return joined(out);
}

function write(node: XmlNode, out: string[]): void {
  if (typeof node === 'string') { out.push(escapeHtml(node)); return; }
  if ('raw' in node) { out.push(node.raw); return; }
  let tag = `<${node.name}`;
  for (const name in node.attributes) {
    const value = name === 'href' ? safeLink(entryOf(node.attributes, name)!) : name === 'src' || name === 'data-src' ? safeSource(entryOf(node.attributes, name)!) : entryOf(node.attributes, name)!;
    if (value === undefined) continue;
    tag += value === '' && name !== 'alt' && name !== 'value' ? ` ${name}` : ` ${name}="${escapeHtml(value).replaceAll('"', '&quot;')}"`;
  }
  out.push(`${tag}>`);
  if (VOID.has(node.name)) return;
  if (VERBATIM.has(node.name)) append(out, node.children.map((child) => (typeof child === 'string' ? child.replace(/<(?=\/)/g, '<\\') : '')));
  else for (const child of node.children) write(child, out);
  out.push(`</${node.name}>`);
}

// A name or a sign in CSS. A line break would end the string, and what is behind it would count as CSS.
export const cssString = (text: string): string => `'${text.replace(/[\0-\x1f\x7f]/g, '').replace(/['\\]/g, '\\$&')}'`;

export const escapeHtml = (text: string): string =>
  text.replace(/[&<>\u00a0\0-\x08\x0b\x0c\x0e-\x1f]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '\u00a0' ? '&nbsp;' : ''));
