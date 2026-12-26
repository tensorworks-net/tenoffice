// Several people at one chart of Microsoft Graph. Its mark says what was read, so it is the same for all of them, whatever
// they edit: nobody writes it, and it stands in nobody's way.
import { expect, test } from 'vitest';
import type { Op, Path } from '../../core/document/op.ts';
import type { ChartFrame, ObjectFrame } from '../../core/drawing/model.ts';
import { shownBy } from '../../core/drawing/object-charts.ts';
import { decodeChanges, encodeChanges } from '../../core/edit/binary/index.ts';
import type { Editor } from '../../core/edit/index.ts';
import { readChartObject } from '../../core/ole/chart/object.ts';
import { graph } from '../../core/ole/chart/testing.ts';
import { plainText, richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import { editPresentation, fits } from '../edit/index.ts';
import type { Presentation } from '../model.ts';
import { pptx } from '../pptx/index.ts';
import { ppt } from './index.ts';

const data = graph(), blank = createPresentation();
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 16, 0, 0, 0, 8, 8, 2, 0, 0, 0]);
const object: ObjectFrame = {
  type: 'object', id: '2', frame: { x: 72, y: 144, width: 400, height: 300 }, program: 'MSGraph.Chart.8', data: 'object',
  image: { type: 'image', media: 'picture' }, ...shownBy(readChartObject(data)!.chart),
};
const media = { ...blank.media, object: { type: 'application/vnd.openxmlformats-officedocument.oleObject', data }, picture: { type: 'image/png', data: PNG } };
const file = await ppt.write!({ ...blank, media, slides: [{ ...blank.slides[0]!, shapes: [object] }] });

const AT: Path = ['slides', 0, 'shapes', 0], TITLE: Op = { path: [...AT, 'chart', 'title'], set: { text: richText('By month') } };
const VALUE: Op = { path: [...AT, 'chart', 'series', 0, 'values', 'values'], at: 1, remove: 1, insert: [20] };
const shown = ({ slides }: Presentation, at = 0): ChartFrame | ObjectFrame => slides[0]!.shapes[at] as ChartFrame | ObjectFrame;
const said = (presentation: Presentation, at = 0): unknown => {
  const { type, chart } = shown(presentation, at);
  return [type, chart?.title?.text && plainText(chart.title.text), chart?.series[0]?.values?.values];
};

// Each opens the file; what they do goes to the other as it does over a network.
async function two(): Promise<readonly [Editor<Presentation>, Editor<Presentation>]> {
  const open = async (client: number): Promise<Editor<Presentation>> => editPresentation(await ppt.read!(file) as Presentation, { client });
  return [await open(1), await open(2)];
}
function exchange(a: Editor<Presentation>, b: Editor<Presentation>): void {
  const sent = [encodeChanges(a.changes(b.version)), encodeChanges(b.changes(a.version))] as const;
  expect([b.merge(decodeChanges(sent[0])), a.merge(decodeChanges(sent[1]))]).toEqual([[], []]);
  expect(a.document).toEqual(b.document);
}
async function saved(editor: Editor<Presentation>, at = 0): Promise<unknown[]> {
  return [said(await ppt.read!(await ppt.write!(editor.document)) as Presentation, at), said(await pptx.read!(await pptx.write!(editor.document)) as Presentation, at)];
}

test('the title that one gives to an embedded chart is in the files of both', async () => {
  const [ann, bob] = await two();
  expect(shown(ann.document)).toMatchObject({ type: 'object', chartMark: (shown(bob.document) as ObjectFrame).chartMark });
  ann.apply([TITLE]);
  exchange(ann, bob);
  const edited = ['chart', 'By month', [11, 21]];
  for (const editor of [ann, bob]) expect(await saved(editor)).toEqual([edited, edited]);
});

test('a title from one and a value from the other both stay, and the object does when all is undone', async () => {
  const [ann, bob] = await two(), before = (shown(ann.document) as ObjectFrame).chartMark;
  ann.apply([TITLE]);
  bob.apply([VALUE]);
  exchange(ann, bob);
  expect((shown(ann.document) as ObjectFrame).chartMark).toBe(before);
  const edited = ['chart', 'By month', [11, 20]];
  for (const editor of [ann, bob]) expect(await saved(editor)).toEqual([edited, edited]);
  ann.undo();
  bob.undo();
  exchange(ann, bob);
  const again = await ppt.read!(await ppt.write!(ann.document)) as Presentation, kept = shown(again) as ObjectFrame;
  expect(said(again)).toEqual(['object', 'Sales', [11, 21]]);
  expect(again.media[kept.data!]!.data).toEqual(data);
});

test('an object that somebody puts there comes to the others with its mark, and only a text is one', async () => {
  const [ann, bob] = await two(), copy = { ...shown(ann.document), id: '9' } as ObjectFrame;
  ann.apply([{ path: ['slides', 0, 'shapes'], at: 1, remove: 0, insert: [copy] }]);
  exchange(ann, bob);
  expect(shown(bob.document, 1)).toEqual(copy);
  bob.apply([{ path: ['slides', 0, 'shapes', 1, 'chart', 'title'], set: { text: richText('By month') } }]);
  exchange(ann, bob);
  expect([said(ann.document), ...await saved(ann, 1)]).toEqual([['object', 'Sales', [11, 21]], ['chart', 'By month', [11, 21]], ['chart', 'By month', [11, 21]]]);
  const place = ['slides', '*', 'shapes', '*'];
  expect([fits(place, copy), fits(place, { ...copy, chartMark: 5 })]).toEqual([true, false]);
});
