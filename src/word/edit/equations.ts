// Equations: objects in the line, or on a line of their own. What is in one is OMML, which core/math reads and lays out.
import { get, type Path } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import { thereIs } from '../../core/error.ts';
import type { Patch } from '../../core/text/delta.ts';
import { piecesIn, textOf, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import type { CharacterProps, Revision } from '../../core/text/properties.ts';
import type { MathEmbed, WordDocument } from '../model.ts';
import { insertEmbed } from './whole.ts';

const element = (content: string): string => (/^\s*<m:oMath[\s/>]/.test(content) ? content : `<m:oMath>${content}</m:oMath>`);

// `omml`: an m:oMath element, or what is in one.
export function insertEquation(document: WordDocument, selection: TextSelection, omml: string, display?: MathEmbed['display']): TextEdit {
  const embed: MathEmbed = { type: 'math', omml: element(omml), ...(display && { display }) };
  return insertEmbed(document, selection, embed, {});
}

export const setEquation = (document: WordDocument, selection: TextSelection, path: Path, omml: string): TextEdit => change(document, selection, path, { omml: element(omml) });
export const setEquationDisplay = (document: WordDocument, selection: TextSelection, path: Path, display: MathEmbed['display'] | null): TextEdit => change(document, selection, path, { display });

function change(document: WordDocument, selection: TextSelection, path: Path, to: Patch<MathEmbed>): TextEdit {
  const there = get(document, path) as MathEmbed | undefined;
  thereIs(there?.type === 'math' ? there : undefined, `equation at ${path.join('/')}`);
  return { ops: setProps<MathEmbed>(document, path, to), selection };
}

// With tracking on, `tracking` of core/math/edit records what changes within an equation. Not in one that the same person has
// just put in: that is recorded already, as a whole.
export function isOwnEquation(document: WordDocument, path: Path, { author }: Revision): boolean {
  const offset = path.at(-1) as number, [piece] = piecesIn(textOf(document, path.slice(0, -1)), offset, offset + 1), { inserted } = (piece?.props ?? {}) as CharacterProps;
  return inserted !== undefined && inserted.author === author;
}
