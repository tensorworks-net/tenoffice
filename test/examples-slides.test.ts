// The decks in examples/slides: files that open again as what they were, and stay that from then on.
import { expect, test } from 'vitest';
import { album } from '../examples/slides/album.ts';
import { company } from '../examples/slides/company.ts';
import { layers } from '../examples/slides/effects/layers.ts';
import { neon } from '../examples/slides/effects/neon.ts';
import { passages } from '../examples/slides/effects/passages.ts';
import { planets } from '../examples/slides/effects/planets.ts';
import { race } from '../examples/slides/effects/race.ts';
import { zoom } from '../examples/slides/effects/zoom.ts';
import { pitch } from '../examples/slides/pitch.ts';
import { report } from '../examples/slides/report.ts';
import { topics } from '../examples/slides/topics.ts';
import { read, write, type Presentation } from '../src/slides/index.ts';
import { validate } from '../src/slides/edit/index.ts';

// But for the names that the file has for media, for the plots of charts and for the workbook that they get there; and for
// the notes, which have a theme of their own in a file.
const NAMES: ReadonlySet<string> = new Set(['media', 'plot', 'workbook']);
const plain = ({ kept: _, media, themes, notesMaster, ...presentation }: Presentation): unknown => [
  Object.values(media).filter(({ type }) => type.startsWith('image/')).length, themes['theme1'], notesMaster?.shapes,
  JSON.parse(JSON.stringify(presentation, (key, value: unknown) => (NAMES.has(key) || (key === 'id' && /^p?\d$/.test(String(value))) ? undefined : value === 'end' ? 'right' : value))),
];

test.each(Object.entries({ pitch, report, company, album, topics, planets, zoom, layers, race, neon, passages }))('%s', async (_, deck) => {
  expect([...validate(deck)]).toEqual([]);
  const again = await read(await write(deck));
  expect(plain(again)).toEqual(plain(deck));
  expect(plain(await read(await write(again)))).toEqual(plain(again));
});

test('links lead to the slides that they name', () => {
  const { slides } = report, text = JSON.stringify(slides[1]);
  expect(slides.slice(2, 5).map(({ id }) => text.includes(`"anchor":"${id}"`))).toEqual([true, true, true]);
  expect(report.sections?.map(({ name, slides }) => [name, slides.length])).toEqual([['Default Section', 2], ['The quarter', 1], ['Regions', 1], ['Products', 3]]);
});
