import { expect, test } from 'vitest';
import type { Edit } from '../../core/document/op.ts';
import { createPresentation } from '../create.ts';
import * as commands from './index.ts';

const blank = createPresentation(), here = commands.selectSlides(0);

// What no menu offers is a mistake in the program, which is told so. What cannot be done where the selection is does nothing.
test.each<[string, () => Edit<unknown>, string]>([
  ['a layout', () => commands.addSlide(blank, here, { layout: 'x' }), "layout 'x'"],
  ['a layout for slides', () => commands.setSlideLayout(blank, here, 'x'), "layout 'x'"],
  ['a layout to remove', () => commands.removeLayout(blank, here, 'x'), "layout 'x'"],
  ['a master', () => commands.addLayout(blank, here, 'constructor'), "master 'constructor'"],
  ['a master with footers', () => commands.setHeaderFooterDefaults(blank, here, ['masters', 'x'], null), "master 'x'"],
  ['a section', () => commands.renameSection(blank, here, 0, 'New'), 'section 0'],
  ['a show', () => commands.removeShow(blank, here, 'x'), "show 'x'"],
  ['a comment', () => commands.resolveComment(blank, here, 'x'), "comment 'x'"],
  ['a slide with notes', () => commands.setNotes(blank, here, 9, 'Hello'), 'slide 9'],
])('%s that is not there', (_, command, what) => expect(command).toThrow(new RangeError(`There is no ${what}`)));
