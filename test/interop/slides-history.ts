// Impress UI tests supply measurements for the saved document. The checks here
// exercise the corresponding objects and styles, without scripting the dialogs.
import assert from 'node:assert/strict';
import { sizeOf } from '../../src/core/drawing/edit/index.ts';
import { fromEmu } from '../../src/core/units.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { paragraphOf, sheetOf } from '../../src/slides/resolve/index.ts';
import type { Example } from './example.ts';
import { exported, folder, nodes, paragraphs, qa, shape } from './slides-qa.ts';

const ui = new URL('../uitest/', qa).href;
const data = 'libreoffice/sd/qa/uitest/data/';
const hundredths = (points: number) => Math.round(fromEmu(points) / 360);

function timing(doc: Presentation) {
  const root = doc.slides[0]!.timing?.root;
  assert.ok(root);
  return nodes(root);
}

export const slideHistory: readonly Example<Presentation>[] = [
  {
    file: data + 'tdf127900.fodp', issue: 'tdf#127900', source: ui + 'impress_tests2/tdf127900.py#L20', office: true,
    title: 'The second slide’s content inherits the master language even after a change on the master',
    check(doc) {
      const item = shape(doc, 1, 1), sheet = sheetOf(doc, doc.slides[1]!);
      const master = sheet.master, style = master?.bodyStyle;
      assert.ok(master && style);
      assert.equal(style.levels[0]?.character?.language, 'hu-HU');
      assert.equal(paragraphOf(item, {}, sheet).character?.language, 'hu-HU');
      const levels = style.levels.map((level, i) => i ? level : { ...level, character: { ...level.character, language: 'nl-NL' } });
      const changed = { ...sheet, master: { ...master, bodyStyle: { ...style, levels } } };
      assert.equal(paragraphOf(item, {}, changed).character?.language, 'nl-NL');
    },
  },
  {
    file: data + 'tdf155863.odp', issue: 'tdf#155863', source: ui + 'impress_tests/tdf155863.py#L20', office: true,
    title: 'The crop retains a 35.97 by 39.98 mm area at the picture’s original resolution',
    check(doc) {
      const item = doc.slides[0]!.shapes[0];
      assert.ok(item?.type === 'picture' && item.image.media && item.image.crop);
      const size = sizeOf(doc.media[item.image.media]!);
      assert.ok(size);
      const { left = 0, right = 0, top = 0, bottom = 0 } = item.image.crop;
      // Impress rounds the raster size and crop margins separately, in hundredths of a millimeter.
      assert.ok(Math.abs(hundredths(size.width * (1 - left - right)) - 3597) <= 2);
      assert.ok(Math.abs(hundredths(size.height * (1 - top - bottom)) - 3998) <= 2);
    },
  },
  {
    file: data + 'tdf159927_dateTime.odp', issue: 'tdf#159927', source: ui + 'impress_tests/tdf159927_dateTime.py#L16', office: true,
    title: 'The date field on the slide uses Finnish',
    check(doc) {
      const date = doc.slides[0]!.shapes.find((item) => item.placeholder?.type === 'date');
      assert.ok(date?.type === 'shape');
      const run = paragraphs(date)[0]!.content[0]!;
      assert.equal(run.embed?.type, 'field');
      assert.equal(run.props.language, 'fi-FI');
    },
  },
  {
    file: data + 'tdf174211.odp', issue: 'tdf#174211', source: ui + 'impress_tests2/tdf174211_copy_paste_arrow_to_writer.py#L18', office: true,
    title: 'The horizontal arrow keeps its 122.5 mm length and 17.64 mm stroke separately',
    check(doc) {
      const { frame, line } = shape(doc);
      assert.ok(frame && line?.width);
      assert.deepEqual([hundredths(frame.width), frame.height, hundredths(line.width)], [12250, 0, 1764]);
      assert.equal(line.tail?.type, 'triangle');
    },
  },
  {
    file: folder + 'ppt/tdf169705.ppt', issue: 'tdf#169705', source: exported(3, 77), office: true,
    title: 'The off-slide picture stays in place up to the PowerPoint XML coordinate limit',
    check(doc, stage) {
      const picture = doc.slides[0]!.shapes.filter((item) => item.type === 'picture')[4];
      assert.ok(picture?.frame);
      const { x, y } = picture.frame;
      assert.equal(x, y);
      if (stage === 'office') assert.equal(fromEmu(x), 0x7fffffff);
      else assert.ok(fromEmu(x) > 0x7fffffff);
    },
  },
  {
    file: folder + 'odp/tdf169941.odp', issue: 'tdf#169941', source: exported(5, 357), office: true,
    title: 'The text and star links jump to the first slide in PowerPoint and keep their shape names in Impress',
    check(doc, stage) {
      const text = paragraphs(shape(doc, 1, 1))[0]!.content[0]!, star = shape(doc, 1, 2);
      const first = doc.slides[0]!;
      assert.deepEqual(first.shapes.map((item) => item.name), ['one', 'two']);
      assert.deepEqual([text.props.link?.anchor, star.link?.anchor], stage === 'office' ? [first.id, first.id] : ['one', 'two']);
    },
  },
  {
    file: folder + 'odp/tdf169825_layout_type.odp', issue: 'tdf#169825', source: exported(5, 885), office: true,
    title: 'A notes layout used on the first slide becomes blank and the second slide retains a title only',
    check(doc) {
      assert.deepEqual(doc.slides.map(({ layout }) => doc.layouts[layout]?.type), ['blank', 'titleOnly']);
    },
  },
  {
    file: folder + 'pptx/tdf169825_vertical_layouts.pptx', issue: 'tdf#169825', source: exported(5, 816),
    title: 'The two vertical layouts keep their different title orientations',
    check(doc) {
      assert.deepEqual(doc.slides.map(({ layout }) => doc.layouts[layout]?.type), ['vertTitleAndTx', 'vertTx']);
    },
  },
  {
    file: folder + 'odp/tdf170166.odp', issue: 'tdf#170166', source: exported(5, 718), office: true,
    title: 'The subtitle suppresses the inherited Wingdings bullet',
    check(doc) {
      const subtitle = shape(doc), first = paragraphs(subtitle)[0]!;
      assert.equal(subtitle.placeholder?.type, 'subtitle');
      assert.equal(paragraphOf(subtitle, first.props, sheetOf(doc, doc.slides[0]!)).paragraph?.bullet?.type, 'none');
    },
  },
  {
    file: folder + 'pptx/tdf169496_hidden_graphic.pptx', issue: 'tdf#169496', source: exported(5, 770),
    title: 'Two shapes can use the same picture while only Graphic 5 is hidden',
    check(doc) {
      const pictures = doc.slides[0]!.shapes.filter((item) => item.type === 'picture');
      const hidden = pictures.find((item) => item.name === 'Graphic 5'), shown = pictures.find((item) => item.name === 'Graphic 4');
      assert.ok(hidden?.hidden && shown && !shown.hidden);
      assert.ok(hidden.image.media && hidden.image.media === shown.image.media);
    },
  },
  {
    file: folder + 'pptx/tdf173682.pptx', issue: 'tdf#173682', source: exported(4, 1570),
    title: 'Two tables with the same style use complementary header, edge and banding settings',
    check(doc) {
      const tables = doc.slides[0]!.shapes.filter((item) => item.type === 'table').map((item) => item.table);
      assert.equal(tables.length, 2);
      assert.equal(tables[0]!.style, tables[1]!.style);
      for (const [i, { parts }] of tables.entries()) {
        assert.ok(parts);
        const flags = [parts.firstRow, parts.lastRow, parts.firstColumn, parts.lastColumn, parts.bandedRows, parts.bandedColumns];
        assert.deepEqual(flags.map(Boolean), [false, true, true, true, false, true].map((on) => i ? !on : on));
      }
    },
  },
  {
    file: folder + 'pptx/tdf169781.pptx', issue: 'tdf#169781', source: exported(3, 1356),
    title: 'Both embedded Excel charts keep their previews, including the chart with only a legacy VML image',
    check(doc) {
      const previews = doc.slides.map((slide) => {
        const object = slide.shapes.find((item) => item.type === 'object');
        assert.ok(object?.data && doc.media[object.data]?.data.length);
        assert.ok(object.image?.media && doc.media[object.image.media]?.data.length);
        return object.image.media;
      });
      assert.equal(new Set(previews).size, 2);
    },
  },
  {
    file: folder + 'odp/tdf169952_multiple_OLEs.odp', issue: 'tdf#169952', source: exported(3, 1397), office: true,
    title: 'The three slides keep separate embedded objects and their previews',
    check(doc) {
      const embedded = doc.slides.map((slide) => {
        const object = slide.shapes[0];
        assert.ok(object?.type === 'object' && object.data && doc.media[object.data]?.data.length);
        assert.ok(object.image?.media && doc.media[object.image.media]?.data.length);
        return object.data;
      });
      assert.equal(new Set(embedded).size, 3);
    },
  },
  {
    file: folder + 'odp/tdf169952.odp', issue: 'tdf#169952', source: exported(3, 1387), office: true,
    title: 'A spreadsheet on the second slide does not displace the two-series chart',
    check(doc) {
      assert.deepEqual(doc.slides.map(({ shapes }) => shapes.find((item) => item.type === 'chart')?.chart.series.length), [1, 2]);
      const sheet = doc.slides[1]!.shapes.find((item) => item.type === 'object');
      assert.ok(sheet?.data && doc.media[sheet.data]?.data.length);
    },
  },
  {
    file: folder + 'pptx/tdf169694.pptx', issue: 'tdf#169694', source: exported(3, 64),
    title: 'The entrance animation still targets the embedded spreadsheet',
    check(doc) {
      const object = doc.slides[0]!.shapes[0];
      assert.ok(object?.type === 'object' && object.data && doc.media[object.data]?.data.length);
      assert.equal(timing(doc).find((node) => node.type === 'set')?.target?.shape, object.id);
    },
  },
  {
    file: folder + 'odp/tdf169675_3d_object_anim.odp', issue: 'tdf#169675', source: exported(4, 229), office: true,
    title: 'The 3D object, shape and group each have a valid animation target',
    check(doc) {
      const targets = timing(doc).flatMap((node) => node.target?.shape ?? []);
      assert.deepEqual([...new Set(targets)], doc.slides[0]!.shapes.map(({ id }) => id));
      assert.equal(new Set(targets).size, 3);
    },
  },
  {
    file: folder + 'odp/animation-fractional-times.fodp', issue: 'testAnimationFractionalTimes', source: exported(3, 1120), office: true,
    title: 'Transition, repeat, delay, word interval and keyframe keep fractional times',
    check(doc) {
      const effects = timing(doc), animate = effects.find((node) => node.type === 'animate'), repeat = effects.find((node) => node.repeat);
      assert.equal(doc.slides[0]!.transition?.duration, 1.001);
      assert.equal(animate?.duration, 1.001);
      assert.equal(animate?.keyframes?.[1]?.at, 0.29);
      assert.equal(repeat?.repeat, 1.001);
      assert.equal(repeat?.start?.[0]?.delay, 1.003);
      assert.equal(effects.find((node) => node.iterate?.by === 'word')?.iterate?.delay, 1.001);
    },
  },
  {
    file: folder + 'pptx/animation-zero-values.pptx', issue: 'testAnimationZeroValuesAreWritten', source: exported(3, 1296),
    title: 'Fly In starts at zero, Appear and the custom path keep explicit zero preset values',
    check(doc) {
      const effects = timing(doc), sequence = effects.find((node) => node.nodeType === 'mainSeq');
      assert.deepEqual([sequence?.previous?.[0]?.delay, sequence?.next?.[0]?.delay], [0, 0]);
      assert.deepEqual(effects.find((node) => node.attribute?.[0] === 'ppt_y')?.keyframes?.map(({ at }) => at), [0, 1]);
      assert.deepEqual(effects.flatMap((node) => node.preset ?? []).slice(1), [{ class: 'entr', id: 1, subtype: 0 }, { class: 'path', id: 0, subtype: 0 }]);
    },
  },
  {
    file: folder + 'pptx/narration-non-media-shape.pptx', issue: 'testNarrationNonMediaShape', source: exported(1, 1414),
    title: 'The video click and pause command address the linked picture',
    check(doc) {
      const effects = timing(doc), player = doc.slides[0]!.shapes.find((item) => item.type === 'picture');
      assert.ok(player?.media?.url && player.image.media);
      assert.equal(effects.find((node) => node.nodeType === 'interactiveSeq')?.start?.[0]?.target?.shape, player.id);
      assert.equal(effects.find((node) => node.command?.text === 'togglePause')?.target?.shape, player.id);
      assert.equal(effects.find((node) => node.type === 'video')?.target?.shape, player.id);
    },
  },
];
