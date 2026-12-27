// An editable connector or animation names its targets across the slide.
import assert from 'node:assert/strict';
import { resolveGeometry } from '../../src/core/drawing/geometry/shape.ts';
import type { Shape } from '../../src/core/drawing/model.ts';
import { shapePresets } from '../../src/core/odf/enhanced.ts';
import type { Presentation } from '../../src/slides/model.ts';
import type { Example } from './example.ts';
import { exported, folder, nodes, shape } from './slides-qa.ts';

export const slideTargets: readonly Example<Presentation>[] = [
  {
    file: folder + 'odp/tdf149128.odp', issue: 'tdf#149128', source: exported(1, 109), office: true,
    title: 'The connector preceding its two shapes joins the top of the first and bottom of the second',
    check(doc, stage) {
      const [line, from, to] = [shape(doc), shape(doc, 1), shape(doc, 2)];
      assert.deepEqual(line.connector?.start, { shape: from.id, site: 0 });
      assert.deepEqual(line.connector?.end, { shape: to.id, site: 2 });
      if (stage === 'office') assert.ok(line.geometry && 'preset' in line.geometry && line.geometry.preset === 'bentConnector5');
    },
  },
  {
    file: folder + 'odp/tdf66228.odp', issue: 'tdf#66228', source: exported(1, 125), office: true,
    title: 'The three-segment connector on the right sides of two shapes becomes an editable elbow',
    check(doc, stage) {
      const line = shape(doc, 2);
      assert.deepEqual(line.connector?.start, { shape: shape(doc).id, site: 3 });
      assert.deepEqual(line.connector?.end, { shape: shape(doc, 1).id, site: 3 });
      if (stage === 'office') assert.ok(line.geometry && 'preset' in line.geometry && line.geometry.preset === 'bentConnector3');
    },
  },
  {
    file: folder + 'odp/tdf147919.odp', issue: 'tdf#147919', source: exported(1, 135), office: true,
    title: 'Four elbow connectors and four curved connectors retain their routes and attachments',
    check(doc, stage) {
      const shapes = doc.slides[0]!.shapes;
      const lines = shapes.filter((item): item is Shape => item.type === 'shape' && !!item.connector);
      assert.equal(lines.length, 8);
      for (const line of lines) {
        for (const end of [line.connector?.start, line.connector?.end]) assert.ok(shapes.some(({ id }) => id === end?.shape));
      }
      if (stage === 'office') {
        assert.deepEqual(lines.map(({ geometry }) => geometry && 'preset' in geometry && geometry.preset),
          ['bentConnector2', 'bentConnector3', 'bentConnector4', 'bentConnector5', 'curvedConnector2', 'curvedConnector3', 'curvedConnector4', 'curvedConnector5']);
      }
      // OpenDocument uses paths and PowerPoint uses presets.
      const paths = lines.map(({ geometry, frame }) => resolveGeometry(geometry, frame!.width, frame!.height, shapePresets).paths[0]!.path);
      assert.deepEqual(paths.slice(0, 4).map((path) => path.filter(([command]) => command === 'L').length), [2, 3, 4, 5]);
      for (const curve of paths.slice(4)) assert.ok(curve.some(([command]) => command === 'C'));
    },
  },
  {
    file: folder + 'odp/tdf99213-target-missing.odp', issue: 'tdf#99213', source: exported(3, 1159), office: true,
    title: 'Saving omits only the missing target and keeps the effect on an empty line’s text',
    check(doc, stage) {
      const root = doc.slides[0]!.timing?.root;
      assert.ok(root);
      const effects = nodes(root).filter(({ attribute }) => attribute?.includes('style.visibility'));
      if (stage !== 'read') assert.equal(effects.length, 2);
      assert.deepEqual(effects.flatMap(({ target }) => target ?? []), [
        { shape: shape(doc).id, paragraphs: [0, 0] }, { shape: shape(doc, 1).id },
      ]);
    },
  },
];
