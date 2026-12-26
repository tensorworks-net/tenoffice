// What is known about a document besides what it says, its settings, and its page color.
import type { Color } from '../../core/color.ts';
import type { Edit } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import type { Patch } from '../../core/text/delta.ts';
import type { Settings, WordDocument } from '../model.ts';
import { withoutBackgrounds } from './sections.ts';

export { setProperties, stampProperties, type PropertyChange } from '../../core/document/properties.ts';

export const setSettings = <S>(document: WordDocument, selection: S, change: Patch<Settings>): Edit<S> => ({ ops: setProps<Settings>(document, ['settings'], change), selection });

// Of all pages, those too that had a background of their own.
export const setPageColor = <S>(document: WordDocument, selection: S, color: Color | null): Edit<S> => ({
  ops: [...setProps<WordDocument>(document, [], { background: color, backgroundFill: null }), ...setSettings(document, selection, { showBackground: color ? true : null }).ops, ...withoutBackgrounds(document)], selection,
});
