// Small documents for the tests of the writer, and what the reader gets out of the files made of them.
import type { Drawing } from '../../core/drawing/model.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import type { Block, Inline, RichText } from '../../core/text/text.ts';
import { strictFile } from '../../../test/strict/doc.ts';
import { createDocument } from '../create.ts';
import type { Table, TableCell, WordDocument } from '../model.ts';
import { read } from './read.ts';
import { write } from './write.ts';

export const run = (text: string, props: CharacterProps = {}): Inline => ({ text, props }), embed = (made: object, props: CharacterProps = {}): Inline => ({ embed: made as never, props });
export const paragraph = (content: string | readonly Inline[], props: ParagraphProps = {}): Block => ({ type: 'paragraph', props, content: typeof content === 'string' ? (content ? [run(content)] : []) : content });
export const text = (...blocks: readonly (Block | string)[]): RichText => ({ blocks: blocks.map((block) => (typeof block === 'string' ? paragraph(block) : block)) });
export const trip = (blocks: readonly (Block | string)[], parts: Partial<Omit<WordDocument, 'kind' | 'body'>> = {}): WordDocument => {
  const data = write(createDocument(text(...blocks), parts));
  const [broken] = strictFile(data);
  if (broken) throw new Error(`${broken.rule}: ${broken.detail ?? ''}`);
  return read(data, { onWarning: ({ message }) => { throw new Error(message); } });
};
export const inlines = (document: WordDocument, index = 0): readonly Inline[] => (document.body.blocks[index] as Extract<Block, { type: 'paragraph' }>).content;
export const words = ({ blocks }: RichText): string[] => blocks.map((block) => ('content' in block ? block.content.map(({ text: own }) => own ?? '·').join('') : 'table'));

export const RED = { style: 'single', width: 1, color: { rgb: 'FF0000' } } as const;
export const cell = (content: string | RichText, props = {}): TableCell => ({ props, content: typeof content === 'string' ? text(content) : content });
export const table = (rows: readonly (readonly TableCell[])[], more: Partial<Table> = {}): Block => ({ type: 'table', props: {}, columns: [100, 50, 200], rows: rows.map((cells) => ({ props: {}, cells })), ...more }) as never;
export const tableOf = (document: WordDocument, index = 0): Table => document.body.blocks[index] as never;
export const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (character) => character.charCodeAt(0));
export const picture = (id: string): Drawing => ({ type: 'picture', id, name: 'Pic', frame: { x: 0, y: 0, width: 40, height: 30 }, image: { media: 'p' } }) as never;
export const media = { p: { type: 'image/png', data: PIXEL } } as never;
