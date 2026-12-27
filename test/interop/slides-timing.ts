// Legacy Impress import and export tests, including the ODP conversions made by the original PPT tests.
import assert from 'node:assert/strict';
import { plainText } from '../../src/core/text/text.ts';
import { transitionSeconds } from '../../src/slides/animate/transition.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { odp } from '../../src/slides/odp/index.ts';
import type { Example } from './example.ts';
import { exported, folder, imported, nodes, paragraphs, qa, shape } from './slides-qa.ts';

const asOdp = async (doc: Presentation) => odp.read!(await odp.write!(doc));

function clickGroups(doc: Presentation) {
  const root = doc.slides[0]!.timing?.root;
  assert.ok(root);
  const sequence = root.children?.find((node) => node.nodeType === 'mainSeq');
  const click = sequence?.children?.[0], group = click?.children?.[0], effect = group?.children?.[0];
  assert.deepEqual([root.nodeType, click?.nodeType, group?.nodeType, effect?.nodeType], ['tmRoot', 'clickPar', 'withGroup', 'clickEffect']);
  const width = effect?.children?.find((node) => node.attribute?.includes('ppt_w'));
  assert.equal(width?.keyframes?.[0]?.formula, '#ppt_w*sin(2.5*pi*$)');
}

export const slideTiming: readonly Example<Presentation>[] = [
  {
    file: folder + 'ppt/tdf119629.ppt', issue: 'tdf#119629', source: qa + 'export-tests.cxx#L1920', office: true,
    title: 'The width animation keeps the click and timing groups around it, including through ODP',
    async check(doc, stage) {
      clickGroups(doc);
      if (stage === 'saved') clickGroups(await asOdp(doc));
    },
  },
  {
    file: folder + 'ppt/tdf115394.ppt', issue: 'tdf#115394', source: qa + 'export-tests.cxx#L1707', office: true,
    title: 'Three binary speed settings remain distinct and the first slide has no visible transition',
    check(doc) {
      // PowerPoint reads direction 2 of effect 0 as no transition with the default fast speed.
      assert.deepEqual(doc.slides.map(({ transition }) => transition?.speed ?? 'fast'), ['fast', 'medium', 'slow']);
      assert.equal(doc.slides[0]!.transition?.type ?? 'none', 'none');
      assert.deepEqual(doc.slides.slice(1).map(({ transition }) => transitionSeconds(transition!)), [0.75, 1]);
    },
  },
  {
    file: folder + 'odp/tdf169911.odp', issue: 'tdf#169911', source: exported(4, 1129), office: true,
    title: 'Effects keep their targets even when the source lacks the embedded objects and their previews',
    check(doc) {
      const { shapes, timing } = doc.slides[0]!;
      assert.ok(timing?.root);
      const targets = nodes(timing.root).filter(({ type }) => ['set', 'effect', 'animate'].includes(type));
      assert.equal(targets.length, 19);
      assert.equal(new Set(targets.map(({ target }) => target?.shape)).size, 9);
      for (const { target } of targets) assert.ok(shapes.some(({ id }) => id === target?.shape));
    },
  },
  {
    file: folder + 'pptx/tdf108926.ppt', issue: 'tdf#108926', source: imported(2, 1111), office: true,
    title: 'An empty notes body stays a placeholder below the slide image',
    check(doc) {
      const shapes = doc.slides[0]!.notes?.shapes;
      assert.deepEqual(shapes?.map(({ placeholder }) => placeholder?.type), ['slideImage', 'body']);
      const body = shapes![1];
      assert.ok(body?.type === 'shape' && (!body.text || plainText(body.text) === ''));
    },
  },
  {
    file: folder + 'ppt/tdf126761.ppt', issue: 'tdf#126761', source: qa + 'export-tests.cxx#L1987', office: true,
    title: 'The hyperlink stays underlined when exported to OpenDocument',
    async check(doc) {
      const first = paragraphs(shape(doc))[0]!.content[0]!;
      assert.equal(first.props.link?.url, 'http://www.google.com/');
      const saved = paragraphs(shape(await asOdp(doc)))[0]!.content[0]!;
      assert.equal(saved.props.link?.url, first.props.link.url);
      assert.equal(saved.props.underline, 'single');
    },
  },
  {
    file: folder + 'tdf131269.ppt', issue: 'tdf#131269', source: imported(1, 1128), office: true,
    title: 'All 57 slides are recovered from the legacy PowerPoint document',
    check(doc) {
      // Impress counts the handout page and a notes page per slide, hence 115 pages.
      assert.equal(doc.slides.length, 57);
      assert.equal(new Set(doc.slides.map(({ id }) => id)).size, 57);
    },
  },
];
