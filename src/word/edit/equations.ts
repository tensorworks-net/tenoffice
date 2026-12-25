// Equations: objects in the line, or on a line of their own. What is in one is OMML, which core/math reads and lays out.
import type { Op, Path } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import type { TextEdit, TextSelection } from '../../core/text/edit/index.ts';
import type { MathEmbed, WordDocument } from '../model.ts';
import { insertEmbed } from './whole.ts';

const element = (content: string): string => (/^\s*<m:oMath[\s/>]/.test(content) ? content : `<m:oMath>${content}</m:oMath>`);

// `omml`: an m:oMath element, or what is in one.
export function insertEquation(document: WordDocument, selection: TextSelection, omml: string, display?: MathEmbed['display']): TextEdit {
  const embed: MathEmbed = { type: 'math', omml: element(omml), ...(display && { display }) };
  return insertEmbed(document, selection, embed, {});
}

export const setEquation = (document: WordDocument, path: Path, omml: string): Op[] => setProps<MathEmbed>(document, path, { omml: element(omml) });
export const setEquationDisplay = (document: WordDocument, path: Path, display: MathEmbed['display'] | null): Op[] => setProps<MathEmbed>(document, path, { display });
