// What of a document a comparison has to keep, in a form in which it can be compared.
import { applyDelta, toDelta } from '../../../core/text/delta.ts';
import { omit } from '../../../core/text/edit/index.ts';
import { isParagraph, isRichText, paragraph, type Embed } from '../../../core/text/text.ts';
import type { Table, WordDocument } from '../../model.ts';
import { definitionOf } from '../../resolve/index.ts';
import { headersOf } from './sections.ts';
import { isPlace } from './tokens.ts';

export function essence(document: WordDocument): unknown {
  const bare = (value: unknown, key = ''): unknown => {
    if (isRichText(value)) {
      const kept = toDelta(value).filter((item) => !('insert' in item && typeof item.insert === 'object' && (isPlace(item.insert) || (item.insert.block && item.insert.type !== 'table'))));
      // Whether the last paragraph has an end of its own shows nowhere, and is not recorded. So a text of nothing is the same as one of an
      // empty paragraph, which is what is left where the first one came with a change that is rejected.
      const { blocks } = applyDelta({ blocks: [] }, kept);
      return (blocks.length ? blocks : [paragraph()]).map((block, i, all) => bare(i === all.length - 1 && isParagraph(block) ? omit(block, 'open') : block));
    }
    if (Array.isArray(value)) return value.map((item) => bare(item));
    if (typeof value === 'string' && document.media[value]) return { type: document.media[value].type, size: document.media[value].data.length };
    if (typeof value !== 'object' || value === null) return value;
    if (key === 'list') return { ...value, id: definitionOf(document, String((value as { id: unknown }).id))?.levels };
    const { type } = value as Embed, rest = type === 'table' ? omit(value as Table, 'columns') : type === 'fieldStart' ? omit(value as Embed & { instruction: string }, 'instruction') : value;
    return Object.fromEntries(Object.entries(rest).filter(([name]) => !['id', 'headers', 'footers'].includes(name)).map(([name, item]) => [name, bare(item, name)]));
  };
  // What each section shows: whether it has that from the one before makes no difference, nor whether there is none or an empty one.
  const isShown = (blocks: unknown): boolean => !/^\[\{"type":"paragraph","props":\{[^{}]*\}(?:,"mark":\{[^{}]*\})?,"content":\[\]\}\]$/.test(JSON.stringify(blocks));
  const headers = headersOf(document).map(({ shows: { headers, footers } }) => [headers, footers].map((variants) =>
    Object.fromEntries(Object.entries(variants).map(([variant, id]) => [variant, bare(document.headers[id])] as const).filter(([, blocks]) => isShown(blocks)))));
  return { body: bare(document.body), section: bare(document.section), headers };
}
