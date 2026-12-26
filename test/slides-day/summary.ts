// What a presentation says and shows, a line for each thing, to compare what was made with what comes back from a file.
import type { Drawing } from '../../src/core/drawing/model.ts';
import { toLinear } from '../../src/core/math/linear/write.ts';
import { equationIn } from '../../src/core/math/omml.ts';
import { plainText, type RichText } from '../../src/core/text/text.ts';
import { animationsOf } from '../../src/slides/edit/animations.ts';
import type { Presentation } from '../../src/slides/model.ts';

const said = (text: RichText | undefined): string => (text ? plainText(text, (embed) => (embed.type === 'math' ? `[${toLinear(equationIn(embed as unknown as { omml: string }))}]` : '')).trimEnd().replaceAll('\n', ' / ') : '');

function* drawn(drawings: readonly Drawing[], within: string): Generator<string> {
  for (const [i, drawing] of drawings.entries()) {
    const { x = 0, y = 0, width = 0, height = 0, rotation = 0 } = drawing.frame ?? {}, at = `${within} ${i}`;
    yield `${at} ${drawing.type} ${[x, y, width, height].map((value) => Math.round(value)).join(' ')}${rotation ? ` turned ${Math.round(rotation)}` : ''}`;
    switch (drawing.type) {
      case 'shape': {
        const { text, connector, line, geometry } = drawing;
        yield `${at} ${geometry && 'preset' in geometry ? geometry.preset : geometry ? 'custom' : '-'}${text && said(text) ? ` says ${said(text)}` : ''}${line?.width ? `, line of ${Math.round(line.width * 10) / 10}` : ''}`;
        if (connector) yield `${at} from ${connector.start ? drawings.findIndex(({ id }) => id === connector.start!.shape) : '-'} to ${connector.end ? drawings.findIndex(({ id }) => id === connector.end!.shape) : '-'}`;
        break;
      }
      case 'group': yield* drawn(drawing.children, at); break;
      case 'table': for (const { cells } of drawing.table.rows) yield `${at} ${cells.map(({ text }) => said(text)).join(' | ')}`; break;
      case 'chart': yield `${at} ${drawing.chart.plots.map(({ type }) => type).join()} ${JSON.stringify(drawing.chart.series.map(({ values }) => values?.values))}`; break;
      case 'picture': yield `${at} ${drawing.media ? drawing.media.kind : 'picture'} cropped by ${Object.values(drawing.image.crop ?? {}).map((share) => Math.round(share * 100)).join(' ')}`; break;
      default:
    }
  }
}

export function summaryOf(document: Presentation): string[] {
  return [`${Math.round(document.width)} x ${Math.round(document.height)}`, ...document.slides.flatMap((slide, i) => {
    const at = `slide ${i + 1}`, body = slide.notes?.shapes.find((shape) => shape.type === 'shape' && shape.placeholder?.type === 'body'), animations = animationsOf(document, ['slides', i]);
    return [
      `${at} ${document.layouts[slide.layout]?.name}`, ...drawn(slide.shapes, at),
      ...(slide.transition ? [`${at} comes by ${slide.transition.type}`] : []), ...(animations.length ? [`${at} plays ${animations.map(({ effectClass, trigger }) => `${effectClass} ${trigger}`).join(', ')}`] : []),
      ...(body?.type === 'shape' && said(body.text) ? [`${at} notes ${said(body.text)}`] : []),
    ];
  })];
}
