// Compare the behavior, since slide, shape and relationship ids can change on save.
import assert from 'node:assert/strict';
import { resolveColor, toHex } from '../../src/core/color.ts';
import { cellLook, cellText } from '../../src/core/drawing/paint/cell-look.ts';
import { child, parseXml } from '../../src/core/package/xml.ts';
import { isParagraph, plainText } from '../../src/core/text/text.ts';
import { himetric } from '../../src/core/units.ts';
import { transitionSeconds } from '../../src/slides/animate/transition.ts';
import type { Presentation, TimeNode } from '../../src/slides/model.ts';
import { behind, bodyOf, sheetOf } from '../../src/slides/resolve/index.ts';
import { slidesOfShow, startShow, tick } from '../../src/slides/show/state.ts';
import type { Example } from './example.ts';
import { checkPosition, exported, folder, imported, nodes, paragraphs, shape } from './slides-qa.ts';
import { legacySlides } from './slides-legacy.ts';

function styleOf(doc: Presentation) {
  const { theme, colorMap } = sheetOf(doc, doc.slides[0]!);
  return { theme, colors: { theme: theme.colors, map: colorMap }, tableStyle: (id: string) => doc.tableStyles[id] };
}

function tableAt(doc: Presentation, index = 0) {
  const frame = doc.slides[0]!.shapes[index];
  assert.ok(frame?.type === 'table', 'Missing table');
  return frame.table;
}

function animation(doc: Presentation): TimeNode[] {
  const root = doc.slides[0]!.timing?.root;
  assert.ok(root, 'Missing animation tree');
  return nodes(root);
}

function audio(doc: Presentation, id: string | undefined, bytes: number) {
  const file = id && doc.media[id];
  assert.ok(file && /^audio\/(x-)?wav$/i.test(file.type), 'Missing WAV audio');
  assert.equal(file.data.length, bytes);
  return file;
}

export const slides: readonly Example<Presentation>[] = [
  {
    file: folder + 'pptx/slide-section-test.pptx', issue: 'SlideSectionTest',
    source: 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sd/qa/unit/SlideSectionTest.cxx#L92',
    title: 'Preserve section names and membership across all 13 slides',
    check(doc) {
      assert.deepEqual(doc.sections?.map(({ name, slides }) => [name, slides.length]),
        [['Section-1', 4], ['Section-2', 7], ['Section-3', 2]]);
      assert.deepEqual(doc.sections?.flatMap((s) => s.slides), doc.slides.map((slide) => slide.id));
    },
  },
  ...legacySlides,
  // Presentation settings and the actual order of playback
  {
    file: folder + 'pptx/tdf146223.pptx', issue: 'tdf#146223', source: imported(1, 849),
    title: 'Hide the master artwork on the first slide only',
    check(doc) {
      const [first, second] = doc.slides;
      assert.equal(first?.showMasterShapes, false);
      assert.deepEqual(behind(sheetOf(doc, first)), []);
      assert.ok(behind(sheetOf(doc, second!)).some(({ shapes }) => shapes.length));
    },
  },
  {
    file: folder + 'pptx/tdf125071.pptx', issue: 'tdf#125071', source: exported(1, 364),
    title: 'Two named shows retain their separate orders and repeated slides',
    check(doc) {
      assert.deepEqual(doc.customShows?.map(({ name }) => name), ['Custom1', 'Custom2']);
      const order = doc.customShows.map(({ id }) => slidesOfShow(doc, { show: id }).map((slide) => doc.slides.indexOf(slide) + 1));
      assert.deepEqual(order, [[3, 2, 1], [2, 1, 3, 2]]);
    },
  },
  {
    file: folder + 'pptx/tdf142590.pptx', issue: 'tdf#142590', source: imported(1, 1020),
    title: 'A custom show selected in presentation settings starts on its own first slide',
    check(doc) {
      const which = doc.show?.slides;
      assert.ok(which && 'show' in which);
      assert.equal(doc.customShows?.find(({ id }) => id === which.show)?.name, 'Second');
      assert.equal(startShow(doc, 0).slide, doc.slides[1]!.id);
    },
  },
  {
    file: folder + 'pptx/tdf143129.pptx', issue: 'tdf#143129', source: exported(1, 1709),
    title: 'Custom show number zero is a selection and starts at the fourth slide',
    check(doc) {
      assert.deepEqual(doc.show?.slides, { show: '0' });
      assert.deepEqual(slidesOfShow(doc).map((slide) => doc.slides.indexOf(slide) + 1), [4, 3, 2, 1]);
    },
  },
  {
    file: folder + 'pptx/tdf143126.pptx', issue: 'tdf#143126', source: exported(1, 1697),
    title: 'A narrated show plays the inclusive range of slides two to three',
    check(doc) {
      assert.equal(doc.show?.narration, true);
      assert.deepEqual(doc.show?.slides, { from: 2, to: 3 });
      assert.deepEqual(slidesOfShow(doc).map(({ id }) => id), doc.slides.slice(1, 3).map(({ id }) => id));
    },
  },
  {
    file: folder + 'pptx/tdf142915.pptx', issue: 'tdf#142915', source: imported(1, 992),
    title: 'Manual advance overrides the one-second timings recorded on the slides',
    check(doc) {
      assert.equal(doc.show?.useTimings, false);
      assert.equal(doc.slides[0]?.transition?.after, 1);
      assert.equal(tick(doc, startShow(doc, 0), 5).slide, doc.slides[0]!.id);
    },
  },
  {
    file: folder + 'pptx/tdf143624.pptx', issue: 'tdf#143624', source: exported(1, 321),
    title: 'Turning off automatic slide timings leaves narration enabled',
    check(doc) {
      assert.equal(doc.show?.useTimings, false);
      assert.equal(doc.show?.narration, true);
    },
  },
  {
    file: folder + 'pptx/tdf59323.pptx', issue: 'tdf#59323', source: exported(2, 1906),
    title: 'Every slide retains date, footer and page number placeholders linked to the layout',
    check(doc) {
      assert.equal(doc.slides.length, 3);
      for (const slide of doc.slides) {
        for (const type of ['date', 'footer', 'slideNumber']) {
          const holder = slide.shapes.find((item) => item.placeholder?.type === type);
          assert.ok(holder && !holder.hidden, `Missing or hidden ${type}`);
          const parent = doc.layouts[slide.layout]!.shapes.find((item) => item.placeholder?.type === type);
          assert.ok(parent && parent.placeholder?.index === holder.placeholder?.index, `Unmatched ${type}`);
        }
      }
    },
  },
  {
    file: folder + 'pptx/tdf150770.pptx', issue: 'tdf#150770', source: imported(4, 237),
    title: 'Reachable slides in the deck remain four distinct pages',
    check(doc) {
      assert.equal(doc.slides.length, 4);
      assert.equal(new Set(doc.slides.map(({ id }) => id)).size, 4);
    },
  },

  // Actions on shapes, groups, pictures and text
  {
    file: folder + 'pptx/tdf144616.pptx', issue: 'tdf#144616', source: imported(4, 618),
    title: 'Seven shape actions distinguish relative jumps, a particular slide, ending the show and a URL',
    check(doc) {
      assert.deepEqual(doc.slides[0]!.shapes.map(({ link }) => link), [
        { action: 'firstslide' }, { action: 'lastslide' }, { action: 'nextslide' }, { action: 'previousslide' },
        { anchor: doc.slides[1]!.id }, { action: 'endshow' }, { url: 'http://www.example.com/' },
      ]);
    },
  },
  {
    file: folder + 'pptx/tdf141704.pptx', issue: 'tdf#141704', source: imported(1, 937),
    title: 'Pictures retain click actions including a jump to slide six',
    check(doc) {
      const links = doc.slides.map((s) => s.shapes.find(({ type }) => type === 'picture')?.link);
      assert.deepEqual(links, [
        { action: 'lastslide' }, { action: 'nextslide' }, { action: 'previousslide' }, { url: 'http://www.example.com/' },
        { anchor: doc.slides[5]!.id }, { action: 'endshow' }, { action: 'firstslide' },
      ]);
    },
  },
  {
    file: folder + 'pptx/tdf144917.pptx', issue: 'tdf#144917', source: imported(1, 886),
    title: 'The external link stays on the second object inside a group',
    check(doc) {
      const group = doc.slides[0]!.shapes[0];
      assert.ok(group?.type === 'group');
      assert.equal(group.children[1]?.link?.url, 'http://www.example.com/');
      assert.equal(group.link, undefined);
    },
  },
  {
    file: folder + 'pptx/tdf144918.pptx', issue: 'tdf#144918', source: imported(1, 863),
    title: 'The middle slide links to the titled slides on either side',
    check(doc) {
      const titles = doc.slides[1]!.shapes.map(({ link }) => {
        const index = doc.slides.findIndex((s) => s.id === link?.anchor);
        return plainText(shape(doc, 0, index).text!);
      });
      assert.deepEqual(titles, ['First slide', 'Third slide']);
    },
  },
  {
    file: folder + 'pptx/tdf148965.pptx', issue: 'tdf#148965', source: imported(1, 722),
    title: 'Links to untitled slides use slide identity regardless of localized default names',
    check(doc) {
      assert.deepEqual(doc.slides[1]!.shapes.map(({ link }) => link?.anchor), [doc.slides[0]!.id, doc.slides[2]!.id]);
    },
  },
  {
    file: folder + 'pptx/tdf149314.pptx', issue: 'tdf#149314', source: imported(1, 679),
    title: 'Text links on two paragraphs target the first and third slides',
    check(doc) {
      const links = paragraphs(shape(doc, 0, 1)).map((p) => p.content[0]?.props.link?.anchor);
      assert.deepEqual(links, [doc.slides[0]!.id, doc.slides[2]!.id]);
    },
  },

  // Timings, media and commands
  {
    file: folder + 'pptx/tdf115394.pptx', issue: 'tdf#115394', source: imported(2, 1342),
    title: 'Explicit fade durations take precedence over slow, medium and fast presets',
    check(doc) {
      assert.deepEqual(doc.slides.map(({ transition }) => transitionSeconds(transition!)), [1, 0.75, 0.5, 0.25, 4.25]);
    },
  },
  {
    file: folder + 'pptx/tdf115394-zero.pptx', issue: 'tdf#115394', source: exported(3, 383),
    title: 'A recorded ten-millisecond transition duration survives rounding',
    check(doc) {
      assert.equal(doc.slides[0]?.transition?.duration, 0.01);
    },
  },
  {
    file: folder + 'pptx/tdf148478_transitionMusic.pptx', issue: 'tdf#148478', source: exported(3, 1078),
    title: 'A non-ASCII transition sound keeps its WAV data under a PowerPoint-compatible filename on save',
    check(doc, stage) {
      const sound = doc.slides[0]!.transition?.sound;
      assert.ok(sound && sound !== 'stop');
      const file = audio(doc, sound.media, 122448);
      if (stage === 'saved') assert.match(file.name ?? '', /^\/ppt\/media\/[ -~]+\.wav$/i);
    },
  },
  {
    file: folder + 'pptx/tdf44223.pptx', issue: 'tdf#44223', source: exported(3, 1185),
    title: 'Animation and transition sounds stay distinct and the first follows its animation immediately',
    check(doc) {
      const all = animation(doc), sound = all.find((n) => n.type === 'audio');
      audio(doc, sound?.target?.sound?.media, 11140);
      const start = sound?.start?.[0];
      assert.ok(start?.event === 'begin' && start.delay === 0);
      assert.ok(start.node && all.some(({ id }) => id === start.node), 'Missing sound trigger');
      const next = doc.slides[1]?.transition?.sound;
      assert.ok(next && next !== 'stop');
      audio(doc, next.media, 28074);
    },
  },
  {
    file: folder + 'pptx/tdf120573.pptx', issue: 'tdf#120573', source: exported(3, 1058),
    title: 'A sound icon plays embedded WAV audio using the original picture as target',
    check(doc) {
      const item = doc.slides[0]?.shapes[0];
      assert.ok(item?.type === 'picture' && item.media?.kind === 'audio');
      audio(doc, item.media.media, 285228);
      assert.equal(animation(doc).find((n) => n.type === 'audio')?.target?.shape, item.id);
    },
  },
  {
    file: folder + 'pptx/tdf106867.pptx', issue: 'tdf#106867', source: exported(2, 1317),
    title: 'The playback command targets the embedded AVI movie',
    check(doc) {
      const movie = doc.slides[0]?.shapes[2];
      assert.ok(movie?.type === 'picture' && movie.media?.kind === 'video' && movie.media.media);
      const file = doc.media[movie.media.media];
      assert.ok(file?.data.length && file.name?.endsWith('.avi'));
      assert.equal(animation(doc).find((n) => n.command?.text === 'togglePause')?.target?.shape, movie.id);
    },
  },
  {
    file: folder + 'ppt/tdf116899.ppt', issue: 'tdf#116899', source: imported(4, 98), office: true,
    title: 'PowerPoint binary key times containing the automatic marker span zero to one',
    check(doc) {
      const timed = animation(doc).filter((n) => n.keyframes);
      assert.ok(timed.length);
      for (const n of timed) assert.deepEqual(n.keyframes!.map(({ at }) => at), [0, 1], n.attribute?.[0]);
    },
  },
  {
    file: folder + 'pptx/tdf119118.pptx', issue: 'tdf#119118', source: exported(3, 1109),
    title: 'Text animates letter by letter with an absolute 200 millisecond delay',
    check(doc) {
      assert.deepEqual(animation(doc).find((n) => n.iterate)?.iterate, { by: 'letter', delay: 0.2 });
    },
  },
  {
    file: folder + 'pptx/tdf111863.pptx', issue: 'tdf#111863', source: exported(2, 1144),
    title: 'Exit animation fades the shape out and then hides it',
    check(doc) {
      const all = animation(doc), fade = all.find((n) => n.effect === 'fade');
      assert.equal(fade?.transition, 'out');
      assert.ok(all.some((n) => n.type === 'set' && n.to === 'hidden' && n.target?.shape === fade.target?.shape));
    },
  },
  {
    file: folder + 'pptx/tdf112280.pptx', issue: 'tdf#112280', source: exported(2, 1350),
    title: 'A full-turn spin remains a 360 degree animation',
    check(doc) {
      assert.equal(animation(doc).find((n) => n.type === 'rotate')?.by, 360);
    },
  },
  {
    file: folder + 'pptx/tdf112333.pptx', issue: 'tdf#112333', source: exported(2, 1374),
    title: 'A color animation enables a solid fill as well as setting its color',
    check(doc) {
      const all = animation(doc);
      assert.equal(all.find((n) => n.attribute?.includes('fill.type'))?.to, 'solid');
      assert.equal(all.find((n) => n.attribute?.includes('fill.on'))?.to, 'true');
      assert.ok(all.some((n) => n.type === 'color' && n.attribute?.includes('fillcolor')));
    },
  },
  {
    file: folder + 'pptx/tdf112334.pptx', issue: 'tdf#112334', source: exported(2, 1505),
    title: 'An animation changing the text color keeps its paragraph target',
    check(doc) {
      const text = animation(doc).find((n) => n.type === 'color' && n.attribute?.includes('style.color'));
      assert.deepEqual(text?.target?.paragraphs, [0, 0]);
    },
  },
  {
    file: folder + 'pptx/tdf112086.pptx', issue: 'tdf#112086', source: exported(2, 1536),
    title: 'Animated width and height both start at numeric zero and end at the original size',
    check(doc) {
      for (const attribute of ['ppt_w', 'ppt_h']) {
        const frames = animation(doc).find((n) => n.attribute?.includes(attribute))?.keyframes;
        assert.deepEqual(frames, [{ at: 0, value: 0 }, { at: 1, value: '#' + attribute }]);
      }
    },
  },
  {
    file: folder + 'pptx/tdf104789.pptx', issue: 'tdf#104789', source: exported(3, 843),
    title: 'The opacity command stays attached to the shape with a dissolve animation',
    check(doc) {
      const all = animation(doc), opacity = all.find((n) => n.type === 'set' && n.attribute?.includes('style.opacity'));
      assert.ok(opacity?.target?.shape);
      assert.equal(opacity.target.shape, all.find((n) => n.effect === 'dissolve')?.target?.shape);
    },
  },
  {
    file: folder + 'pptx/tdf112089.pptx', issue: 'tdf#112089', source: exported(2, 1519),
    title: 'The chart visibility animation references the chart itself',
    check(doc) {
      const chart = doc.slides[0]!.shapes.find(({ type }) => type === 'chart');
      assert.ok(chart);
      assert.equal(animation(doc).find((n) => n.to === 'visible')?.target?.shape, chart.id);
    },
  },
  {
    file: folder + 'pptx/tdf168755_anim_on_SmartArt.pptx', issue: 'tdf#168755', source: exported(4, 196),
    title: 'A SmartArt entrance targets the diagram on the slide',
    check(doc) {
      const diagram = doc.slides[0]!.shapes.find(({ type }) => type === 'diagram');
      assert.ok(diagram && diagram.id !== '-1');
      assert.equal(animation(doc).find((n) => n.effect === 'fade')?.target?.shape, diagram.id);
    },
  },
  {
    file: folder + 'pptx/tdf104792-smart-art-animation.pptx', issue: 'tdf#104792', source: exported(3, 791),
    title: 'Separate fades on two SmartArt points retain distinct subtargets',
    check(doc) {
      const diagram = doc.slides[0]!.shapes.find(({ type }) => type === 'diagram');
      assert.ok(diagram);
      const points = animation(doc).filter((n) => n.type === 'effect').map(({ target }) => {
        assert.equal(target?.shape, diagram.id);
        assert.ok(target.part && 'diagram' in target.part);
        return target.part.diagram;
      });
      assert.equal(new Set(points).size, 2);
    },
  },

  // Text, fields and document properties
  {
    file: folder + 'pptx/tdf140852.pptx', issue: 'tdf#140852', source: exported(2, 1812),
    title: 'One column on a slide overrides the two-column layout and keeps the 10 mm gap',
    check(doc) {
      const sheet = sheetOf(doc, doc.slides[0]!);
      assert.ok(sheet.layout?.shapes.some((s) => s.type === 'shape' && s.body?.columns === 2));
      const body = bodyOf(shape(doc), sheet);
      assert.equal(body.columns, 1);
      assert.equal(body.columnGap, himetric(1000));
    },
  },
  {
    file: folder + 'pptx/tdf120028.pptx', issue: 'tdf#120028', source: imported(4, 245),
    title: 'Four columns with no gap keep the 13.5 point font separate from the shrink factor',
    check(doc) {
      const item = shape(doc);
      assert.equal(item.body?.columns, 4);
      assert.equal(item.body.columnGap ?? 0, 0);
      assert.equal(paragraphs(item)[0]?.content[0]?.props.size, 13.5);
      assert.ok(item.body.fit?.type === 'text' && item.body.fit.scale! < 1);
    },
  },
  {
    file: folder + 'pptx/tdf126234.pptx', issue: 'tdf#126234', source: exported(4, 412),
    title: 'A Wingdings bullet can be four times the text size',
    check(doc) {
      const bullet = paragraphs(shape(doc))[0]?.props.bullet;
      assert.equal(bullet?.font, 'Wingdings');
      assert.deepEqual(bullet.size, { relative: 4 });
    },
  },
  {
    file: folder + 'pptx/tdf134862.pptx', issue: 'tdf#134862', source: exported(1, 867),
    title: 'The mixed Hebrew and Latin paragraph reads right to left',
    check(doc) {
      assert.equal(paragraphs(shape(doc))[0]?.props.rtl, true);
    },
  },
  {
    file: folder + 'pptx/tdf128684.pptx', issue: 'tdf#128684', source: imported(4, 467),
    title: 'A counterclockwise shape rotation retains clockwise text orientation',
    check(doc) {
      const item = shape(doc);
      assert.equal(item.frame?.rotation, 270);
      assert.equal(item.body?.direction, 'rotated90');
    },
  },
  {
    file: folder + 'pptx/tdf119649.pptx', issue: 'tdf#119649', source: imported(2, 525),
    title: 'The closing parenthesis after colored text returns to the default color',
    check(doc) {
      const runs = paragraphs(shape(doc, 1))[0]!.content;
      assert.deepEqual(runs.map(({ text, props }) => [text, props.color]), [
        ['default_color(', undefined], ['colored_text', { rgb: 'CE181E' }], [')', undefined],
      ]);
    },
  },
  {
    file: folder + 'pptx/tdf148685.pptx', issue: 'tdf#148685', source: imported(2, 415),
    title: 'An explicit underline color stops before two automatically colored underlines',
    check(doc) {
      const runs = paragraphs(shape(doc, 1))[0]!.content;
      assert.deepEqual(runs.map(({ text, props }) => [text, props.underline, props.underlineColor]), [
        ['TEXT ', 'single', { rgb: 'A1467E' }], ['TE', 'single', undefined], ['XT', 'single', undefined],
      ]);
    },
  },
  {
    file: folder + 'pptx/tdf96061.pptx', issue: 'tdf#96061', source: exported(4, 808),
    title: 'A yellow highlight applies only to the first paragraph',
    check(doc) {
      assert.deepEqual(paragraphs(shape(doc)).map((p) => p.content[0]?.props.highlight), [{ rgb: 'FFFF00' }, undefined]);
    },
  },
  {
    file: folder + 'pptx/tdf119087.pptx', issue: 'tdf#119087', source: exported(4, 650),
    title: 'Green text retains a separate purple outline',
    check(doc) {
      const props = paragraphs(shape(doc))[0]!.content[0]!.props;
      assert.deepEqual(props.color, { rgb: '00B050' });
      assert.ok(props.outline && props.outline !== true);
      assert.deepEqual(props.outline.fill, { type: 'solid', color: { rgb: '7030A0' } });
    },
  },
  {
    file: folder + 'pptx/tdf151547-transparent-white-text.pptx', issue: 'tdf#151547', source: imported(4, 786),
    title: 'Fully transparent white text stays transparent when theme colors are resolved',
    check(doc) {
      const color = paragraphs(shape(doc))[0]!.content[0]!.props.color;
      assert.ok(color);
      assert.deepEqual(resolveColor(color, styleOf(doc).colors), [255, 255, 255, 0]);
    },
  },
  {
    file: folder + 'pptx/tdf149588_transparentSolidFill.pptx', issue: 'tdf#149588', source: imported(4, 838),
    title: 'Gray text retains 20 percent opacity through the slide color map',
    check(doc) {
      const color = paragraphs(shape(doc, 6))[0]!.content[0]!.props.color;
      assert.ok(color);
      assert.deepEqual(resolveColor(color, styleOf(doc).colors), [99, 99, 99, 0.2]);
    },
  },
  {
    file: folder + 'pptx/tdf126324.pptx', issue: 'tdf#126324', source: exported(2, 452),
    title: 'The custom date field keeps its displayed value of 17',
    check(doc) {
      const field = paragraphs(shape(doc))[0]!.content[0]?.embed;
      assert.ok(field?.type === 'field' && 'text' in field);
      assert.equal(field.text, '17');
    },
  },
  {
    file: folder + 'pptx/tdf91378.pptx', issue: 'tdf#91378', source: exported(2, 536),
    title: 'An empty custom string property survives alongside a populated one',
    check(doc) {
      assert.equal(doc.properties.custom?.['Testing'], '');
      assert.equal(doc.properties.custom?.['Hello'], 'Hi');
    },
  },
  {
    file: folder + 'pptx/tdf93097.pptx', issue: 'tdf#93097', source: imported(3, 1025),
    title: 'The document title is read from the core metadata',
    check(doc) {
      assert.equal(doc.properties.title, 'ss');
    },
  },

  // Geometric transforms and shape appearance
  {
    file: folder + 'pptx/tdf91999_rotateShape.pptx', issue: 'tdf#91999', source: exported(2, 1653),
    title: 'Rotating a custom shape through 180 degrees preserves its original position',
    check(doc) {
      const item = shape(doc, 1);
      assert.equal(item.name, 'CustomShape 2');
      assert.equal(item.frame?.rotation, 180);
      checkPosition(item, 2960640, 1449000);
    },
  },
  {
    file: folder + 'pptx/tdf114845_rotateShape.pptx', issue: 'tdf#114845', source: exported(2, 1670),
    title: 'The second arrow connector keeps its vertical flip and offset',
    check(doc) {
      const arrow = shape(doc, 4);
      assert.equal(arrow.name, 'Straight Arrow Connector 9');
      assert.equal(arrow.frame?.flipV, true);
      checkPosition(arrow, 4059000, 3287520);
    },
  },
  {
    file: folder + 'pptx/tdf137675.pptx', issue: 'tdf#137675', source: exported(1, 1730),
    title: 'An open sine curve retains the no-fill setting on its custom path',
    check(doc) {
      const geometry = shape(doc).geometry;
      assert.ok(geometry && 'custom' in geometry);
      assert.equal(geometry.custom.paths[0]?.fill, 'none');
    },
  },
  {
    file: folder + 'pptx/tdf112088.pptx', issue: 'tdf#112088', source: exported(2, 1363),
    title: 'Coincident gradient stops retain a hard color change at the midpoint',
    check(doc) {
      const fill = shape(doc, 2).fill;
      assert.ok(fill?.type === 'gradient');
      assert.deepEqual(fill.stops.map(({ at }) => at), [0.5, 0.5]);
      assert.notDeepEqual(fill.stops[0]!.color, fill.stops[1]!.color);
    },
  },
  {
    file: folder + 'pptx/tdf125573_FontWorkScaleX.pptx', issue: 'tdf#125573', source: exported(3, 726),
    title: 'A legacy downward WordArt arch uses the full width of its path',
    check(doc) {
      const body = shape(doc).body;
      assert.equal(body?.warp?.preset, 'textArchDown');
      assert.equal(body?.fromWordArt, true);
    },
  },
  {
    file: folder + 'pptx/tdf128213-shaperot.pptx', issue: 'tdf#128213', source: exported(4, 752),
    title: 'WordArt keeps its quarter-turn camera rotation on the text body',
    check(doc) {
      const scene = parseXml(`<root>${shape(doc).body?.scene3d ?? ''}</root>`);
      assert.equal(child(scene, 'a:scene3d', 'a:camera', 'a:rot')?.attributes['rev'], '5400000');
    },
  },
  {
    file: folder + 'pptx/tdf140865Wordart3D.pptx', issue: 'tdf#140865', source: exported(1, 1659),
    title: 'WordArt retains the extrusion, contour, bevels and separate 3D colors',
    check(doc) {
      const scene = parseXml(`<root>${shape(doc).body?.scene3d ?? ''}</root>`);
      const extrusion = child(scene, 'a:sp3d');
      assert.equal(extrusion?.attributes['extrusionH'], '342900');
      assert.equal(extrusion.attributes['contourW'], '12700');
      assert.deepEqual(child(extrusion, 'a:bevelT')?.attributes, { w: '114300', h: '38100', prst: 'softRound' });
      assert.equal(child(extrusion, 'a:bevelB')?.attributes['h'], '152400');
      assert.equal(child(extrusion, 'a:extrusionClr', 'a:srgbClr')?.attributes['val'], '990000');
      assert.equal(child(extrusion, 'a:contourClr', 'a:srgbClr')?.attributes['val'], '009876');
    },
  },

  // Table grids and style precedence
  {
    file: folder + 'pptx/tdf123090.pptx', issue: 'tdf#123090', source: exported(2, 428),
    title: 'A merged second cell keeps both its text and the width of its underlying columns',
    check(doc) {
      const table = tableAt(doc), cell = table.rows[0]!.cells[1]!;
      assert.equal(plainText(cell.text), 'aaa');
      const width = table.columns.slice(1, 1 + (cell.columnSpan ?? 1)).reduce((total, col) => total + col.width, 0);
      assert.ok(Math.abs(width - himetric(9136)) <= himetric(1), 'Merged cell should be 91.36 mm wide');
    },
  },
  {
    file: folder + 'pptx/tdf156718.pptx', issue: 'tdf#156718', source: imported(1, 468),
    title: 'Table style keeps bold black headings, a bottom border and a blue first-column cell',
    check(doc) {
      const table = tableAt(doc), env = styleOf(doc);
      for (const [row, column] of [[0, 0], [0, 1], [0, 2], [1, 0]] as const) {
        const text = cellText(table, row, column, env);
        assert.equal(text.bold, true);
        assert.equal(toHex(resolveColor(text.color!, env.colors)), '000000');
      }
      assert.ok((cellLook(table, 0, 0, env).borders.bottom?.value.width ?? 0) > 0);
      const fill = cellLook(table, 1, 0, env).fill;
      assert.ok(fill?.value.type === 'solid');
      assert.equal(toHex(resolveColor(fill.value.color, fill.environment.colors)), '5B9BD5');
    },
  },
  {
    file: folder + 'pptx/tdf173410.pptx', issue: 'tdf#173410', source: imported(1, 349),
    title: 'Corner cell styling requires both the corresponding row and column to be enabled',
    check(doc) {
      const env = styleOf(doc);
      const colors = (index: number) => {
        const table = tableAt(doc, index);
        return table.rows.map((row, y) => row.cells.map((_, x) => {
          const fill = cellLook(table, y, x, env).fill;
          assert.ok(fill?.value.type === 'solid');
          return toHex(resolveColor(fill.value.color, fill.environment.colors));
        }));
      };
      const red = 'FF0000', green = '00FF00', blue = '0000FF', white = 'FFFFFF';
      assert.deepEqual(colors(0), [[green, green, green], [white, white, white], [blue, blue, blue]]);
      assert.deepEqual(colors(1), [[red, green, red], ['FFFF00', white, 'FF00FF'], [red, blue, red]]);
    },
  },

  // PowerPoint 97–2003. Check navigation against the slide it reaches, also when converted to PPTX.
  {
    file: folder + 'ppt/tdf168736-1.ppt', issue: 'tdf#168736', source: exported(3, 1331), office: true,
    title: 'A run with a next-slide jump advances through the show',
    check(doc) {
      const link = paragraphs(shape(doc, 2))[0]!.content[0]?.props.link;
      assert.equal(link?.action, 'nextslide');
      assert.equal(link.url, undefined);
    },
  },
  {
    file: folder + 'ppt/tdf168736-2.ppt', issue: 'tdf#168736', source: exported(3, 1343), office: true,
    title: 'The quiz grid links to each question and each picture leads back to the grid',
    check(doc) {
      const [board, ...questions] = doc.slides, rows = tableAt(doc, 2).rows.slice(1);
      assert.equal(questions.length, 25);
      for (const [i, question] of questions.entries()) {
        const cell = rows[i % 5]!.cells[Math.floor(i / 5)]!;
        const forward = cell.text.blocks.find(isParagraph)?.content[0]?.props.link;
        assert.equal(forward?.anchor, question.id);
        assert.equal(forward.url, undefined);
        const back = question.shapes.find((item) => item.type === 'picture')?.link;
        assert.equal(back?.anchor, board!.id);
        assert.equal(back.url, undefined);
      }
    },
  },
  {
    file: folder + 'ppt/tdf168786.ppt', issue: 'tdf#168786', source: exported(1, 225), office: true,
    title: 'Three shapes whose target slides are missing have no working link',
    check(doc) {
      const buttons = doc.slides[0]!.shapes.filter((item) => item.type === 'shape').slice(2, 5);
      assert.equal(buttons.length, 3);
      for (const item of buttons) {
        assert.equal(item.link?.anchor, undefined);
        assert.equal(item.link?.url, undefined);
        assert.ok(!item.link?.action || item.link.action === 'ppaction://noaction');
      }
    },
  },
  {
    file: folder + 'ppt/tdf136911.ppt', issue: 'tdf#136911', source: exported(1, 936), office: true,
    title: 'The first linked run keeps its web address when another text box links to a file',
    check(doc) {
      assert.equal(paragraphs(shape(doc))[0]!.content[0]?.props.link?.url, 'http://google.com');
      assert.equal(paragraphs(shape(doc, 1))[0]!.content[0]?.props.link?.url, 'wps.txt');
    },
  },
  {
    file: folder + 'ppt/tdf173869.ppt', issue: 'tdf#173869', source: imported(4, 216), office: true,
    title: 'PowerPoint in a version 4 compound file loads its one content shape',
    check(doc) {
      const content = doc.slides[0]!.shapes.filter((item) => !item.placeholder);
      assert.equal(content.length, 1);
      assert.equal(plainText(shape(doc).text!), 'CFB v4 test slide');
    },
  },
  {
    file: folder + 'ppt/tdf77747.ppt', issue: 'tdf#77747', source: imported(4, 124), office: true,
    title: 'Hebrew list numbers keep the dash after each label',
    check(doc) {
      const list = paragraphs(shape(doc));
      assert.equal(list.length, 2);
      for (const { props: { bullet } } of list) {
        assert.ok(bullet?.type === 'number');
        assert.equal(bullet.scheme, 'hebrew2Minus');
      }
    },
  },
  {
    file: folder + 'ppt/tdf166030.ppt', issue: 'tdf#166030', source: imported(4, 225), office: true,
    title: 'The second paragraph retains the indent of its nested bullet',
    check(doc) {
      const { bullet, indentStart } = paragraphs(shape(doc))[1]!.props;
      assert.equal(bullet?.type, 'character');
      assert.ok(Math.abs(indentStart! - himetric(952)) <= himetric(1), 'Expected a 9.52 mm left indent');
    },
  },
  {
    file: folder + 'ppt/tdf143315-WordartWithoutBullet.ppt', issue: 'tdf#143315', source: exported(4, 870), office: true,
    title: 'WordArt without a list stays free of bullets and hanging indents',
    check(doc) {
      const item = shape(doc), { bullet, indentStart, indentFirst } = paragraphs(item)[0]!.props;
      assert.equal(item.body?.warp?.preset, 'textPlain');
      assert.ok(!bullet || bullet.type === 'none');
      assert.equal(indentStart ?? 0, 0);
      assert.equal(indentFirst ?? 0, 0);
    },
  },
  {
    file: folder + 'ppt/tdf122899_Arc_90_to_91_clockwise.ppt', issue: 'tdf#122899', source: imported(4, 344), office: true,
    title: 'Unsigned PowerPoint 97 arc coordinates keep the near-full arc about 9 cm wide',
    check(doc) {
      const width = shape(doc).frame!.width;
      assert.ok(Math.abs(width - himetric(9000)) < himetric(20), 'Expected the 90 mm arc');
    },
  },
  {
    file: folder + 'ppt/tdf105150.ppt', issue: 'tdf#105150', source: imported(2, 755), office: true,
    title: 'The rectangle uses the slide background even when the slide inherits it',
    check(doc) {
      assert.equal(shape(doc, 1).backgroundFill, true);
    },
  },
  {
    file: folder + 'ppt/tdf48083.ppt', issue: 'tdf#48083', source: imported(4, 434), office: true,
    title: 'Only the second of the two foreground shapes uses the slide background',
    check(doc) {
      assert.deepEqual([shape(doc), shape(doc, 1)].map((s) => !!s.backgroundFill), [false, true]);
    },
  },

  // Repeating a show in PowerPoint and Impress. A deliberate ODP pause has no equivalent in PPTX.
  {
    file: folder + 'ppt/loopNoPause.ppt', issue: 'tdf#83247', source: imported(4, 314), office: true,
    title: 'A looping PowerPoint show has no delay between runs',
    check(doc) {
      assert.equal(doc.show?.loop, true);
      assert.equal(doc.show.restartAfter ?? 0, 0);
    },
  },
  {
    file: folder + 'odp/loopNoPause.odp', issue: 'tdf#83247', source: imported(4, 301), office: true,
    title: 'An absent ODF presentation pause means an immediate restart',
    check(doc) {
      assert.equal(doc.show?.loop, true);
      assert.equal(doc.show.restartAfter ?? 0, 0);
    },
  },
  {
    file: folder + 'odp/loopPause10.odp', issue: 'tdf#83247', source: imported(4, 288),
    title: 'An explicit ten-second pause survives an Impress save',
    check(doc) {
      assert.equal(doc.show?.loop, true);
      assert.equal(doc.show.restartAfter, 10);
    },
  },

  // Impress documents exported to PowerPoint
  {
    file: folder + 'odp/tdf103567.odp', issue: 'tdf#103567', source: imported(2, 354), office: true,
    title: 'Picture clicks alternate between a web link and a next-slide action',
    check(doc) {
      const pictures = doc.slides[0]!.shapes.filter((item) => item.type === 'picture');
      assert.deepEqual(pictures.map(({ link }) => link?.url ?? link?.action),
        ['http://example.com/', 'nextslide', 'http://example.com/', 'nextslide']);
    },
  },
  {
    file: folder + 'odp/tdf119223.odp', issue: 'tdf#119223', source: exported(4, 731), office: true,
    title: 'Pictures, formulas, lines, text boxes, tables and groups keep their object names',
    check(doc) {
      assert.deepEqual(doc.slides[0]!.shapes.map(({ name }) => name),
        ['SomeCustomShape', 'SomePicture', 'SomeFormula', 'SomeLine', 'SomeTextbox', 'SomeTable', 'SomeGroup']);
    },
  },
  {
    file: folder + 'odp/tdf111785.odp', issue: 'tdf#111785', source: exported(2, 1756), office: true,
    title: 'The hatch keeps its red background beneath the black pattern',
    check(doc) {
      const { fill } = shape(doc);
      assert.ok(fill?.type === 'pattern');
      assert.deepEqual(fill.background, { rgb: 'ED1C24' });
      assert.deepEqual(fill.foreground, { rgb: '000000' });
    },
  },
  {
    file: folder + 'odp/tdf149126.odp', issue: 'tdf#149126', source: exported(2, 222), office: true,
    title: 'The triangle converts to an editable PowerPoint triangle',
    check(doc) {
      const { geometry } = shape(doc);
      assert.ok(geometry && 'preset' in geometry);
      assert.equal(geometry.preset, 'triangle');
    },
  },
  {
    file: folder + 'odp/tdf99224.odp', issue: 'tdf#99224', source: exported(2, 982), office: true,
    title: 'An image with a text overlay retains both the picture and the letter',
    check(doc) {
      const { fill, text } = shape(doc);
      assert.ok(fill?.type === 'image' && fill.media && doc.media[fill.media]?.data.length);
      assert.equal(plainText(text!), 'x');
    },
  },
  {
    file: folder + 'odp/tdf108925.odp', issue: 'tdf#108925', source: imported(2, 1071), office: true,
    title: 'A one-percent Impress bullet scales to the PowerPoint minimum on conversion only',
    check(doc, stage) {
      const { bullet } = paragraphs(shape(doc))[0]!.props;
      assert.equal(bullet?.type, 'character');
      assert.deepEqual(bullet.size, { relative: stage === 'office' ? 0.25 : 0.01 });
    },
  },
  {
    file: folder + 'odp/tdf112647.odp', issue: 'tdf#112647', source: exported(2, 1570), office: true,
    title: 'Fixed line spacing of 21.17 mm is retained as an absolute distance',
    check(doc) {
      const { lineSpacing } = paragraphs(shape(doc))[0]!.props;
      assert.ok(lineSpacing && 'exactly' in lineSpacing);
      assert.ok(Math.abs(lineSpacing.exactly - himetric(2117)) < 0.01);
    },
  },
  {
    file: folder + 'odp/tdf149551_btlr.odp', issue: 'tdf#149551', source: exported(4, 1245), office: true,
    title: 'Bottom-to-top text corresponds to a 270-degree PowerPoint rotation',
    check(doc) {
      assert.equal(shape(doc).body?.direction, 'rotated270');
    },
  },
  {
    file: folder + 'odp/tdf149551_tbrl90.odp', issue: 'tdf#149551', source: exported(4, 1213), office: true,
    title: 'Top-to-bottom sideways text corresponds to a 90-degree PowerPoint rotation',
    check(doc) {
      assert.equal(shape(doc).body?.direction, 'rotated90');
    },
  },
  {
    file: folder + 'odp/tdf118768-brake.odp', issue: 'tdf#118768', source: exported(3, 923), office: true,
    title: 'The brake effect uses shape-relative formulas and reverses the shear and final movement',
    check(doc) {
      const [move, shear, brake] = animation(doc).filter((node) => node.type === 'animate');
      assert.equal(move?.from, '(-#ppt_w/2)');
      assert.equal(move.to, '(#ppt_x)');
      assert.equal(String(shear?.from), '0');
      assert.equal(String(shear?.to), '-1');
      assert.equal(shear?.autoReverse, true);
      assert.equal(brake?.by, '(#ppt_h/3+#ppt_w*0.1)');
      assert.equal(brake.autoReverse, true);
    },
  },
  {
    file: folder + 'odp/tdf118783.odp', issue: 'tdf#118783', source: exported(3, 832), office: true,
    title: 'A full turn animates the rotation attribute of the shape',
    check(doc) {
      const turn = animation(doc).find((node) => node.type === 'rotate');
      assert.deepEqual(turn?.attribute, ['r']);
      assert.equal(turn?.by, 360);
    },
  },
  {
    file: folder + 'odp/tdf118806.odp', issue: 'tdf#118806', source: exported(3, 551), office: true,
    title: 'The curved motion path starts at the layout origin',
    check(doc) {
      const motion = animation(doc).find((node) => node.type === 'motion');
      assert.equal(motion?.origin, 'layout');
      assert.match(motion.path!, /^M 0 0\s+C /);
    },
  },
  {
    file: folder + 'odp/tdf118835.odp', issue: 'tdf#118835', source: exported(3, 870), office: true,
    title: 'The hue changes by 180 degrees with unchanged saturation and lightness',
    check(doc) {
      const steps = animation(doc).filter((node) => node.type === 'color' && node.by);
      assert.deepEqual(steps.map((node) => node.attribute?.[0]), ['style.color', 'fillcolor', 'stroke.color']);
      for (const step of steps) assert.deepEqual(step.by, { channels: [180, 0, 0] });
    },
  },
  {
    file: folder + 'odp/tdf118836.odp', issue: 'tdf#118836', source: exported(3, 940), office: true,
    title: 'The animated scale is 250 percent on both axes',
    check(doc) {
      assert.deepEqual(animation(doc).find((node) => node.type === 'scale')?.by, { x: 2.5, y: 2.5 });
    },
  },
];
