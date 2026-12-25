// What of a document a comparison has to keep, in a form in which it can be compared.
import { applyDelta, toDelta } from '../../../core/text/delta.ts';
import { isMarker, omit } from '../../../core/text/edit/index.ts';
import { isRichText, type Embed } from '../../../core/text/text.ts';
import type { Table, WordDocument } from '../../model.ts';
import { definitionOf } from '../../resolve/index.ts';
import { isPlace } from './tokens.ts';

// Without headers: one that has come can be emptied, but not taken away.
export function essence(document: WordDocument, headers = true): unknown {
  const bare = (value: unknown, key = ''): unknown => {
    if (isRichText(value)) {
      const kept = toDelta(value).filter((item) => !('insert' in item && typeof item.insert === 'object' && (isPlace(item.insert) || (item.insert.block && isMarker(item.insert)))));
      return applyDelta({ blocks: [] }, kept).blocks.map((block) => bare(block));
    }
    if (Array.isArray(value)) return value.map((item) => bare(item));
    if (typeof value !== 'object' || value === null) return value;
    if (key === 'headers' || key === 'footers') return Object.fromEntries(Object.entries(value).map(([variant, id]) => [variant, bare(document.headers[String(id)])]));
    if (key === 'list') return { ...value, id: definitionOf(document, String((value as { id: unknown }).id))?.levels };
    const { type } = value as Embed, rest = type === 'table' ? omit(value as Table, 'columns') : type === 'fieldStart' ? omit(value as Embed & { instruction: string }, 'instruction') : value;
    return Object.fromEntries(Object.entries(rest).filter(([name]) => name !== 'id' && (headers || (name !== 'headers' && name !== 'footers'))).map(([name, item]) => [name, bare(item, name)]));
  };
  return { body: bare(document.body), section: bare(document.section) };
}
