// PowerPoint's "Merge Shapes" for buttons. To be loaded when somebody wants it:
//
//   const { merging } = await import('tenoffice/slides/input/merge');
//   input.run(merging('union', environment));                          // the one in which the slide is painted
import { mergeShapes, type Merging } from '../../../core/drawing/edit/merge/index.ts';
import type { Command } from '../../../core/text/edit/input/index.ts';
import { lettersOf, type SlideEnvironment } from '../../layout/index.ts';
import type { Presentation } from '../../model.ts';
import { sheetAt } from '../../resolve/index.ts';
import { onDrawn, type PresentationSelection } from '../selection.ts';

export type { Merging };

// A text without a box is merged as its letters, bent if it is WordArt.
export const merging = (how: Merging, environment: SlideEnvironment): Command<Presentation, PresentationSelection> => onDrawn((document, selection) =>
  mergeShapes(document, selection, how, {
    ...(environment.presets && { presets: environment.presets }),
    letters({ drawing, frame, path }) {
      const sheet = drawing.type === 'shape' && sheetAt(document, path);
      return sheet ? lettersOf(drawing, frame, sheet, environment) : undefined;
    },
  }));
