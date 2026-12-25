import { expect, test } from 'vitest';
import { Editor } from '../../core/edit/index.ts';
import { embeds } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { fits } from './fits.ts';
import { STARTS } from './fuzzing.ts';
import { editDocument } from './index.ts';
import { document, table } from './testing.ts';

const misfit = (place: string, value: unknown): boolean => !fits(place.split('/'), value);

test('documents fit as they are, and what stands in their text does', () => {
  for (const start of STARTS) {
    const whole = start();
    for (const [key, value] of Object.entries(whole)) if (key !== 'kind') expect(misfit(key, value), key).toBe(false);
    for (const { embed } of embeds(whole.body)) expect(misfit('body/*', embed), embed.type).toBe(false);
  }
});

test('what cannot be laid out or written does not fit', () => {
  for (const [place, value] of Object.entries({
    body: 5, 'body/*': { type: 'table', block: true }, 'body/*/type': 'endnote', 'body/*/rows/*/cells': [{}], 'body/*/columns/*': 'wide', 'body/*/content': 'text', 'body/*/anchor/x/relativeTo': 'moon',
    'body/props/size': 'large', 'body/props/font': 'Arial', 'body/paragraph/list': 'l', 'body/props/extra': '<w:b>', 'styles/a': { type: 'paragraph' }, 'styles/a/type': 'text', 'section/width': 1e300,
    'theme/colors/accent1': 'red', 'comments/c/content': 'why', 'media/m/data': 'bytes', 'settings/latentStyles': '&', 'listDefinitions/d/levels': [{}],
  })) expect(misfit(place, value), place).toBe(true);
});

test('what a document has to have cannot be taken away, and what it may have can', () => {
  for (const place of ['body', 'section', 'styles', 'section/width', 'theme/colors/accent1', 'body/*/content', 'styles/a/name']) expect(misfit(place, undefined), place).toBe(true);
  for (const place of ['body/*/rows/*', 'styles/a', 'body/props/size', 'body/*/anchor', 'background', 'headers/h']) expect(misfit(place, undefined), place).toBe(false);
});

test('an editor refuses what a stranger sends if it does not fit', () => {
  const start = document([table([['a']])]), honest = editDocument(start, { client: 1 }), stranger = new Editor<WordDocument>(start, { client: 2 });
  stranger.apply([{ path: ['body', 0, 'rows', 0, 'cells'], set: 'none' }]);
  expect(honest.merge(stranger.changes())).toHaveLength(1);
  expect(honest.document).toBe(start);
});
