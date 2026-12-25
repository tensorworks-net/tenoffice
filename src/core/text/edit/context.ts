// What the commands on formatting ask the application: only it knows its styles, and what can be selected besides text.
import type { Path } from '../../document/op.ts';
import type { CharacterProps, ParagraphProps } from '../properties.ts';
import type { Paragraph } from '../text.ts';
import { rangeOf, type TextRange, type TextSelection } from './selection.ts';

export interface TextContext<D> {
  // The text a selection covers: one stretch, or the content of cells or shapes, and of tables in the middle of it.
  ranges(document: D, selection: TextSelection): readonly TextRange[];
  // What is in force in a paragraph of the text at a path, and for characters in it with these properties, with all that
  // comes from styles.
  paragraph(document: D, path: Path, paragraph: Paragraph): ParagraphProps;
  character(document: D, path: Path, paragraph: Paragraph, props: CharacterProps): CharacterProps;
}

// Text without styles.
export const PLAIN: TextContext<unknown> = {
  ranges: (document, selection) => [rangeOf(document, selection)],
  paragraph: (_document, _path, paragraph) => paragraph.props,
  character: (_document, _path, _paragraph, props) => props,
};
