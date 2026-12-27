// What is done to the master and the layouts while one of them is seen instead of a slide.
import type { Placeholder } from '../../../core/drawing/model.ts';
import type { Control, Look } from '../../kit/control.ts';
import * as base from '../../kit/icons/base.ts';
import { textBox } from '../../kit/icons/insert.ts';
import * as icons from '../../kit/icons/slide.ts';
import type { SlidesUi } from '../ui.ts';

const design = () => import('../../../slides/edit/design.ts');
const standing = ({ standing: there }: SlidesUi): Look => (there ? {} : { off: true });
const layout = ({ standing: there }: SlidesUi): Look => (there?.list === 'layouts' ? {} : { off: true });

const PLACES: readonly (readonly [Placeholder['type'], string])[] = [['title', 'Title'], ['object', 'Anything'], ['body', 'Text'], ['picture', 'Picture'], ['chart', 'Chart'], ['table', 'Table'], ['media', 'Video or sound']];

export const SLIDES_MASTER: readonly Control<SlidesUi>[] = [
  {
    id: 'master-placeholder', label: 'Placeholder', icon: textBox, kind: 'menu', group: 'Design', words: 'insert title text picture', look: layout,
    entries: () => PLACES.map(([type, label]) => ({
      label, run: async (ui) => {
        const { insertPlaceholder } = await design(), { standing: there, document: { width, height } } = ui;
        if (there) ui.input.run((document) => insertPlaceholder(document, there.id, type, type === 'title' ? { x: width * 0.07, y: height * 0.05, width: width * 0.86, height: height * 0.19 } : { x: width * 0.25, y: height * 0.3, width: width * 0.5, height: height * 0.45 }));
      },
    })),
  },
  { id: 'master-layout', label: 'New layout', icon: base.plus, group: 'Design', words: 'add', look: standing, run: async (ui) => { (await import('../masters.ts')).newLayout(ui); } },
  { id: 'master-duplicate', label: 'Duplicate layout', icon: icons.duplicate, group: 'Design', look: layout, run: async (ui) => { (await import('../masters.ts')).copyLayout(ui); } },
  { id: 'master-rename', label: 'Rename layout', icon: base.edit, group: 'Design', look: standing, run: async (ui) => { await (await import('../masters.ts')).rename(ui); } },
  { id: 'master-delete', label: 'Delete layout', icon: base.trash, group: 'Design', look: layout, run: async (ui) => { (await import('../masters.ts')).removeStanding(ui); } },
  { id: 'master-close', label: 'Back to the slides', text: true, group: 'Design', words: 'close master', look: standing, run: async (ui) => { (await import('../masters.ts')).toggleMasters(ui); } },
];
