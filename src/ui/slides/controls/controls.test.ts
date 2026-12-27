import { expect, test } from 'vitest';
import type { Entries } from '../../kit/control.ts';
import { createPresentation } from '../../../slides/index.ts';
import { titleOf } from '../links.ts';
import { MENU } from '../menu.ts';
import { SLIDES_TOOLBARS } from '../toolbars.ts';
import type { SlidesUi } from '../ui.ts';
import { SLIDES_CONTROLS } from './index.ts';

const known = new Map(SLIDES_CONTROLS.map((control) => [control.id, control]));
const namesIn = (entries: Entries<SlidesUi>): string[] => entries.flatMap((entry) => (typeof entry === 'string' ? (entry === '-' ? [] : [entry]) : entry && 'menu' in entry && Array.isArray(entry.menu) ? namesIn(entry.menu as Entries<SlidesUi>) : []));

test('what the toolbars and the menu name is there', () => {
  const wanted = [...SLIDES_TOOLBARS.flatMap(({ items, icon }) => [...items, ...(icon ? [icon] : [])]), ...namesIn(MENU), ...[...known.values()].flatMap((control) => ('more' in control && control.more ? [control.more] : []))];
  expect(wanted.filter((id) => !known.has(id))).toEqual([]);
});

test('no two controls want the same keys', () => {
  const keys = [...known.values()].flatMap(({ keys: own }) => own ?? []);
  expect(keys.filter((one, i) => keys.indexOf(one) !== i)).toEqual([]);
});

test('slides have names in lists', () => {
  const { slides } = createPresentation({ slides: [{ title: 'What  is\nnew' }, { layout: 'Blank' }, { title: 'long '.repeat(30) }] });
  expect(slides.map((slide, i) => titleOf(slide, i)).map((name) => name.slice(0, 20))).toEqual(['1. What is new', 'Slide 2', '3. long long long lo']);
});
