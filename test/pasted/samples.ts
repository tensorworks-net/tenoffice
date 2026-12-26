// What is in `files`, as the clipboard has it, and what comes of it in each application.
import { existsSync, readFileSync } from 'node:fs';
import type { Clipboard } from '../../src/core/text/edit/input/index.ts';
import { outlineOfSheet, outlineOfSlide, outlineOfWord } from './outline.ts';
import { intoSheet, intoSlide, intoWord } from './paste.ts';

const TYPES = { html: 'text/html', rtf: 'text/rtf', txt: 'text/plain' } as const;

// One thing in several types, which are files that differ in their extensions.
export const clipboardOf = (path: string): Clipboard => Object.fromEntries(Object.entries(TYPES).flatMap(([extension, type]) => {
  const file = `${path}.${extension}`;
  return existsSync(file) ? [[type, readFileSync(file, extension === 'rtf' ? 'latin1' : 'utf8')]] : [];
}));

export const sample = (name: string): Clipboard => clipboardOf(new URL(`files/${name}`, import.meta.url).pathname);

export interface Outlines { readonly document: string; readonly sheet: string; readonly slide: string }
export async function pasted(name: string): Promise<Outlines> {
  const clipboard = sample(name);
  return { document: outlineOfWord(await intoWord(clipboard)).trimEnd(), sheet: outlineOfSheet(await intoSheet(clipboard)), slide: outlineOfSlide(await intoSlide(clipboard)) };
}

// Lines written further in, as they stand in a test.
export const lines = ([text = '']: TemplateStringsArray): string => text.replace(/^\n/, '').replace(/^ {6}/gm, '');
