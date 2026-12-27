// PowerPoint regressions recorded in Impress, DrawingML and PDF export tests.
import assert from 'node:assert/strict';
import { frameInParent } from '../../src/core/drawing/geometry/transform.ts';
import type { Group } from '../../src/core/drawing/model.ts';
import { decodePng } from '../../src/core/image/png.ts';
import type { GroupItem, Scene } from '../../src/core/paint/scene.ts';
import { plainText } from '../../src/core/text/text.ts';
import { fromEmu } from '../../src/core/units.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { bodyOf, frameOf, paragraphOf, sheetOf } from '../../src/slides/resolve/index.ts';
import type { Example } from './example.ts';
import { checkPosition, exported, folder, imported, nodes, paragraphs, qa, shape } from './slides-qa.ts';

const root = new URL('../../../', qa).href;
const oox = 'libreoffice/oox/qa/unit/data/';
const drawingML = (line: number) => root + 'oox/qa/unit/drawingml.cxx#L' + line;

function group(doc: Presentation): Group {
  const item = doc.slides[0]!.shapes.find((s) => s.type === 'group');
  assert.ok(item, 'Missing group');
  return item;
}

// LibreOffice exports the positions in slide coordinates. DrawingML can instead keep
// the child coordinates and a transform on the parent.
function placed(parent: Group, index: number) {
  const child = parent.children[index];
  assert.ok(child?.frame);
  return { ...child, frame: frameInParent(child.frame, parent) };
}

function timing(doc: Presentation) {
  const first = doc.slides[0]!.timing?.root;
  assert.ok(first, 'Missing slide timing');
  return nodes(first);
}

function links(scene: Scene): NonNullable<GroupItem['link']>[] {
  return scene.flatMap((item) => item.type === 'group' ? [...(item.link ? [item.link] : []), ...links(item.items)] : []);
}

function groupLink(member: boolean): Example<Presentation> {
  return {
    file: 'libreoffice/vcl/qa/cppunit/pdfexport/data/' + (member ? 'group-member-link.fodp' : 'group-link.fodp'),
    issue: member ? 'testGroupMemberClickLinkTagged' : 'testGroupClickLink',
    source: root + 'vcl/qa/cppunit/pdfexport/pdfexport2.cxx#L' + (member ? 4009 : 4072), office: true,
    title: member ? 'Only the linked picture inside a group is clickable' : 'One clickable region spans the whole group',
    async check(doc, _stage, pages) {
      const parent = group(doc), picture = placed(parent, 0);
      assert.equal(picture.type, 'picture');
      assert.equal((member ? parent : picture).link, undefined);
      const target = member ? picture : parent;
      assert.equal(target.link?.url, 'https://example.org/');
      const found = links((await pages())[0]!.scene);
      assert.equal(found.length, 1);
      assert.equal(found[0]!.url, target.link.url);
      for (const key of ['x', 'y', 'width', 'height'] as const)
        assert.ok(Math.abs(found[0]!.bounds[key] - target.frame![key]) < 0.01, 'Unexpected clickable area');
    },
  };
}

export const slidesMore: readonly Example<Presentation>[] = [
  {
    file: folder + 'odp/badPercentageValue.odp', issue: 'testBadPercentageValue', source: exported(5, 467), office: true,
    title: 'Invalid negative opacity leaves the gray cells transparent without an invalid PowerPoint percentage',
    check(doc) {
      const table = doc.slides[0]!.shapes[2];
      assert.ok(table?.type === 'table');
      for (const index of [0, 1]) assert.deepEqual(table.table.rows[4]!.cells[index]!.fill,
        { type: 'solid', color: { rgb: '808080', changes: [['alpha', 0]] } });
    },
  },
  {
    file: folder + 'odp/invalidBuAutoNumEnumValue.odp', issue: 'testInvalidBuAutoNumEnumValue', source: exported(5, 445), office: true,
    title: 'The second list retains uppercase Roman numerals using punctuation supported by the format',
    check(doc, stage) {
      const roman = stage === 'office' ? 'romanUcPeriod' : 'romanUcPlain';
      assert.deepEqual(paragraphs(shape(doc, 2)).map((p) => p.props.bullet?.scheme), ['arabicParenR', 'arabicParenR', roman, roman]);
    },
  },
  {
    file: 'libreoffice/svx/qa/unit/data/tdf145245_ExtrusionPosition.odp', issue: 'tdf#145245', source: root + 'svx/qa/unit/customshapes.cxx#L383', office: true,
    title: 'The same five-centimeter extrusion sits behind, halfway through and in front of the shape',
    check(doc) {
      for (const [index, z] of [0, 900000, 1800000].entries()) {
        const scene = shape(doc, index).scene3d;
        assert.ok(scene);
        const solid = /<a:sp3d\b[^>]*>/.exec(scene)?.[0];
        assert.ok(solid);
        assert.equal(Number(/\bz="([^"]+)"/.exec(solid)?.[1] ?? '0'), z);
        // The two beveled ends take 13,500 EMU each from the 1,800,000 EMU depth.
        assert.match(solid, /\bextrusionH="1773000"/);
      }
    },
  },
  {
    file: folder + 'pptx/group.pptx', issue: 'testGroupsPosition', source: exported(2, 1691),
    title: 'The first and third freeforms keep their horizontal separation within the group',
    check(doc) {
      const parent = group(doc);
      checkPosition(placed(parent, 0), 5004000, 3310560);
      checkPosition(placed(parent, 2), 7760160, 3310560);
    },
  },
  {
    file: folder + 'pptx/group-rot.pptx', issue: 'testGroupsRotatedPosition', source: exported(2, 1707),
    title: 'The crossbar stays at its slide position after scaling the inner group coordinates',
    check(doc) { checkPosition(placed(group(doc), 2), 2857320, 4026960); },
  },
  {
    file: oox + 'tdf141463_GroupTransform.pptx', issue: 'tdf#141463', source: root + 'oox/qa/unit/shape.cxx#L348',
    title: 'A sideways child uses the vertical scale of its group and adds both rotations without shear',
    check(doc) {
      const { frame } = placed(group(doc), 0);
      assert.equal(frame.rotation, 100);
      assert.equal(fromEmu(frame.width), 1920000);
      assert.equal(fromEmu(frame.height), 1440000);
    },
  },
  {
    file: folder + 'odp/group_rotation.odp', issue: 'testGroupRotation', source: exported(2, 1586), office: true,
    title: 'The two children each rotate by minus 20 degrees while their parent stays upright',
    check(doc) {
      const parent = group(doc);
      assert.equal(parent.frame?.rotation ?? 0, 0);
      assert.deepEqual(parent.children.map((s) => s.frame?.rotation), [340, 340]);
    },
  },
  {
    file: folder + 'odp/rotate_flip.odp', issue: 'testRotateFlip', source: exported(2, 1272), office: true,
    title: 'Vertical, double and horizontal reflection preserve the same final angle and dimensions',
    check(doc) {
      const expected = [[false, true, 1170000, 1035720], [true, true, 7108560, 1036440], [true, false, 4140000, 1036440]] as const;
      for (const [index, [horizontal, vertical, x, y]] of expected.entries()) {
        const item = shape(doc, index);
        checkPosition(item, x, y);
        const frame = item.frame!;
        assert.deepEqual([!!frame.flipH, !!frame.flipV, frame.rotation], [horizontal, vertical, 340]);
        assert.deepEqual([fromEmu(frame.width), fromEmu(frame.height)], [1800000, 3600000]);
      }
    },
  },
  {
    file: folder + 'pptx/hidden_group_shape.pptx', issue: 'testHiddenGroupShape', source: exported(5, 807),
    title: 'The entire group stays hidden even when its rectangle is visible on its own',
    check(doc) {
      const parent = group(doc);
      assert.equal(parent.hidden, true);
      assert.equal(parent.children[0]?.type, 'shape');
      assert.ok(!parent.children[0]!.hidden);
    },
  },
  {
    file: folder + 'pptx/group-connector-descr.pptx', issue: 'testGroupConnectorDescription', source: exported(4, 1494),
    title: 'The group and the connector keep their own titles and alternative text',
    check(doc) {
      const line = shape(doc, 1);
      assert.ok(line.connector);
      assert.deepEqual([group(doc), line].map(({ title, description }) => [title, description]),
        [['Title on the group', 'Alt text on the group'], ['Title on the line', 'Alt text on the line']]);
    },
  },
  {
    file: folder + 'pptx/group-shadow.pptx', issue: 'testGroupShadowPPTXImport', source: imported(2, 1404),
    title: 'A translucent black group shadow surrounds the inner group and preserves the red child shadow',
    check(doc) {
      const parent = group(doc), [, nested, red] = parent.children;
      assert.ok(nested?.type === 'group' && nested.children.length > 0);
      const shadow = parent.effects?.outerShadow;
      assert.equal(shadow?.blur, 4);
      assert.deepEqual(shadow.color, { preset: 'black', changes: [['alpha', 0.4]] });
      assert.ok(red?.type === 'shape');
      assert.deepEqual(red.effects?.outerShadow?.color, { rgb: 'FF0000' });
    },
  },
  {
    file: oox + 'smartart-groupshape.pptx', issue: 'testGroupShapeSmartArt', source: drawingML(363),
    title: 'SmartArt nested inside a group still has its component shapes',
    check(doc) {
      const diagram = group(doc).children[0];
      assert.ok(diagram?.type === 'diagram' && diagram.shapes?.length);
    },
  },
  groupLink(false),
  groupLink(true),
  {
    file: folder + 'pptx/hyperlinkOnImage.pptx', issue: 'testHyperlinkOnImage', source: imported(1, 904),
    title: 'A picture jumps to the last slide while its copy there has no action',
    check(doc) {
      const buttons = doc.slides.map((slide) => slide.shapes[1]);
      assert.deepEqual(buttons.map((s) => s?.type), ['picture', 'picture']);
      assert.deepEqual(buttons.map((s) => s?.link), [{ action: 'lastslide' }, undefined]);
    },
  },
  {
    file: folder + 'pptx/hyperlinktest.pptx', issue: 'testTextboxWithHyperlink', source: exported(1, 914),
    title: 'The first text run retains the destination of its web link',
    check(doc) {
      const first = paragraphs(shape(doc))[0]!.content[0]!;
      assert.equal(first.text, 'xkcd');
      assert.equal(first.props.link?.url, 'http://www.xkcd.com/');
    },
  },
  {
    file: oox + 'hyperlink-name.fodp', issue: 'testHyperlinkTooltip', source: root + 'oox/qa/unit/export.cxx#L335', office: true,
    title: 'A link’s accessible name survives as a tooltip independent of the visible text',
    check(doc) {
      const first = paragraphs(shape(doc))[0]!.content[0]!;
      assert.equal(first.text, 'LibreOffice');
      assert.equal(first.props.link?.url, 'https://www.libreoffice.org/');
      assert.equal(first.props.link.tooltip, 'LibreOffice home page');
    },
  },
  {
    file: oox + 'hyperlink-no-name.fodp', issue: 'testHyperlinkNoTooltip', source: root + 'oox/qa/unit/export.cxx#L362', office: true,
    title: 'An unnamed link stays clickable without acquiring the label as its tooltip',
    check(doc) {
      const link = paragraphs(shape(doc))[0]!.content[0]!.props.link;
      assert.equal(link?.url, 'https://www.collaboraoffice.com/');
      assert.equal(link.tooltip, undefined);
    },
  },
  {
    file: folder + 'pptx/pres-with-notes.pptx', issue: 'testNotesAuthorDate', source: exported(5, 114),
    title: 'Both slide comments keep their author and timestamp when saving normally',
    check(doc) {
      const comments = doc.slides.map((slide) => slide.comments![0]!);
      assert.deepEqual(comments.map(({ author, text }) => [doc.commentAuthors?.[author]?.name, plainText(text)]),
        [['Hans Wurst', 'Note 1'], ['Max Muster', 'Note 2']]);
      assert.deepEqual(comments.map((c) => c.date?.slice(0, 19)), ['2024-06-13T12:03:08', '2024-06-13T15:02:18']);
    },
  },
  {
    file: folder + 'pptx/shape-text-rotate.pptx', issue: 'testTextRotation', source: qa + 'export-tests.cxx#L1658',
    title: 'The text turns by 90 degrees within a shape rotated through 180 degrees',
    check(doc) {
      const item = shape(doc);
      assert.equal(item.frame?.rotation, 180);
      assert.equal(item.body?.direction, 'rotated90');
    },
  },
  {
    file: oox + 'shape-text-alignment.pptx', issue: 'testShapeTextAlignment', source: drawingML(251),
    title: 'The paragraph aligned vertically in its shape remains left aligned horizontally',
    check(doc) {
      const item = shape(doc);
      assert.equal(paragraphOf(item, paragraphs(item)[0]!.props, sheetOf(doc, doc.slides[0]!)).paragraph?.align, 'left');
    },
  },
  {
    file: oox + 'shape-text-adjust-left.pptx', issue: 'testShapeTextAdjustLeft', source: drawingML(269),
    title: 'Vertical centering inherited by a title does not turn on horizontal centering',
    check(doc) {
      const item = shape(doc), sheet = sheetOf(doc, doc.slides[0]!);
      const body = bodyOf(item, sheet);
      assert.equal(body.anchor, 'center');
      assert.ok(!body.anchorCenter);
      assert.equal(paragraphOf(item, paragraphs(item)[0]!.props, sheet).paragraph?.align, 'left');
    },
  },
  {
    file: folder + 'pptx/media-placeholder.pptx', issue: 'testMediaPlaceholder', source: exported(4, 1026),
    title: 'An empty media placeholder inherits the matching layout slot and stays empty',
    check(doc) {
      const sheet = sheetOf(doc, doc.slides[0]!), item = shape(doc);
      assert.equal(item.placeholder?.type, 'media');
      const parent = sheet.layout?.shapes.find((s) => s.placeholder?.type === 'media');
      assert.ok(parent?.frame);
      assert.equal(parent.placeholder?.index, item.placeholder.index);
      assert.deepEqual(frameOf(item, sheet), parent.frame);
      assert.ok(!doc.slides[0]!.shapes.some((s) => s.type === 'picture'));
    },
  },
  {
    file: folder + 'pptx/narration.pptx', issue: 'testNarrationMimeType', source: exported(1, 1580),
    title: 'The narration keeps its MP4 audio, original 256-pixel icon and playback target',
    check(doc) {
      const item = doc.slides[0]!.shapes[0];
      assert.ok(item?.type === 'picture' && item.media?.kind === 'audio');
      assert.equal(doc.media[item.media.media!]!.type, 'audio/mp4');
      const icon = doc.media[item.image.media!]!;
      assert.equal(icon.type, 'image/png');
      assert.equal(decodePng(icon.data).height, 256);
      assert.ok(timing(doc).some((t) => t.type === 'audio' && t.media?.narration && t.target?.shape === item.id));
    },
  },
  {
    file: 'libreoffice/sd/qa/filter/eppt/data/video-loop.pptx', issue: 'testLoopingFromAnimation', source: root + 'sd/qa/filter/eppt/eppt.cxx#L162',
    title: 'The video loops indefinitely through its media timing node',
    check(doc) {
      const item = doc.slides[0]!.shapes[0]!;
      assert.ok(item.type === 'picture' && item.media?.kind === 'video');
      assert.ok(timing(doc).some((t) => t.type === 'video' && t.target?.shape === item.id && t.repeat === 'indefinite'));
    },
  },
  {
    file: folder + 'pptx/video-loop-mute.pptx', issue: 'testPptxVideoLoopMute', source: imported(2, 2095),
    title: 'The looped movie stays muted even with a nonzero volume setting',
    check(doc) {
      const video = timing(doc).find((t) => t.type === 'video');
      assert.equal(video?.repeat, 'indefinite');
      assert.equal(video.media?.muted, true);
      assert.equal(video.media.volume, 0.8);
    },
  },
  {
    file: folder + 'odp/tdf169706_invalid_audio_link.odp', issue: 'tdf#169706', source: exported(3, 1229), office: true,
    title: 'A broken audio link leaves the valid animation intact without an incomplete audio node',
    check(doc) {
      const tree = timing(doc);
      assert.ok(tree.some((t) => t.type === 'effect'));
      assert.ok(!tree.some((t) => t.type === 'audio'));
    },
  },
  {
    file: folder + 'pptx/airplane-transition.pptx', issue: 'testAirplaneTransition', source: exported(4, 1407),
    title: 'The airplane transition takes precedence over its fade fallback',
    check(doc) { assert.equal(doc.slides[0]!.transition?.type, 'airplane'); },
  },
  {
    file: folder + 'pptx/MorphTransition.pptx', issue: 'testMorphTransition', source: exported(4, 1528),
    title: 'Morph distinguishes object, word and character matching on consecutive slides',
    check(doc) {
      const modes = doc.slides.slice(1, 4).map(({ transition }) => {
        assert.equal(transition?.type, 'morph');
        return transition.options?.['option'] ?? 'byObject';
      });
      assert.deepEqual(modes, ['byObject', 'byWord', 'byChar']);
    },
  },
];
