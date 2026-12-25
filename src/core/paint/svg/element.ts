// The markup of SVG: elements as data, and how they and their values are written.
import type { Rgba } from '../../color.ts';
import { entryOf } from '../../entries.ts';
import type { Matrix, Rect } from '../scene.ts';

export type Attributes = Readonly<Record<string, string | number | undefined>>;
export interface Element {
  readonly name: string;
  readonly attributes: Attributes;
  readonly children: readonly Element[] | string;
}

export const element = (name: string, attributes: Attributes, children: Element['children'] = []): Element => ({ name, attributes, children });

export const lines = (root: Element): string => [...write(root, '')].join('\n') + '\n';

function* write({ name, attributes, children }: Element, indent: string): Generator<string> {
  let tag = `${indent}<${name}`;
  for (const [key, value] of Object.entries(attributes)) if (value !== undefined) tag += ` ${key}="${typeof value === 'number' ? number(value) : escaped(value)}"`;
  if (!children.length) yield `${tag}/>`;
  else if (typeof children === 'string') yield `${tag}>${escaped(children)}</${name}>`;
  else {
    yield `${tag}>`;
    for (const child of children) yield* write(child, `${indent}  `);
    yield `${indent}</${name}>`;
  }
}

const ENTITIES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escaped = (text: string): string => text.replace(/[&<>"]/g, (character) => entryOf(ENTITIES, character)!).replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '');

// To a thousandth, which is finer than any device.
export const number = (value: number): string => String(Math.round(value * 1000) / 1000 || 0);
export const numbers = (...values: number[]): string => values.map(number).join(' ');
export const area = ({ x, y, width, height }: Rect) => ({ x, y, width, height });
export const matrix = (m: Matrix): string =>
  (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 ? `translate(${numbers(m[4], m[5])})` : `matrix(${m.map((value) => Math.round(value * 1e6) / 1e6 || 0).join(' ')})`);

const hex = (value: number): string => Math.round(value).toString(16).padStart(2, '0');
export const color = (name: string, [red, green, blue, alpha]: Rgba, opacity = `${name}-opacity`): Attributes =>
  ({ [name]: `#${hex(red)}${hex(green)}${hex(blue)}`, [opacity]: alpha < 1 ? alpha : undefined });
