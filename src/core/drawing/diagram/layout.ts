// Lays out a diagram (SmartArt) for which its file has no drawing, as files from before Office 2010 and those that other
// programs wrote have none. ECMA-376 part 1, 21.4: the definition of a layout is a program that makes boxes of the
// data, with constraints on their sizes and rules for what may give way when there is not enough room.
import type { Shape, ShapeStyle } from '../model.ts';
import type { XmlElement } from '../../package/xml.ts';
import type { ReadContext } from '../ooxml/context.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import { boxesOf, type Box } from './boxes.ts';
import { within } from './constraints.ts';
import { readData } from './data.ts';
import { readLooks } from './looks.ts';
import { shapesOf } from './shapes.ts';
import { solve } from './solve.ts';
import { readBoxText, saidSizes, type BoxText } from './text.ts';

export interface DiagramSource {
  readonly data: XmlElement;
  readonly layout: XmlElement;
  readonly style?: XmlElement;
  readonly colors?: XmlElement;
  readonly context: ReadContext;           // for the pictures and links that the data has
}

export interface PlacedBoxes {
  readonly root: Box;
  readonly texts: ReadonlyMap<Box, BoxText>;
}

// The shapes, in a room of this size from 0, 0. Their ids are the points' that they stand for, behind the diagram's own.
export function layOutDiagram(source: DiagramSource, width: number, height: number, environment: DrawingEnvironment, id = ''): readonly Shape[] {
  const placed = placeBoxes(source, width, height, environment);
  return placed ? shapesOf(placed, source, environment, id) : [];
}

// The boxes that shapes are made of, for tests and for whoever wants to know why something is where it is.
export function placeBoxes(source: DiagramSource, width: number, height: number, environment: DrawingEnvironment): PlacedBoxes | undefined {
  const data = readData(source.data), root = data && boxesOf(source.layout, data);
  if (!root || !(width > 0 && height > 0)) return undefined;
  const texts = new Map<Box, BoxText>();
  for (const box of [root, ...within(root)]) {
    const text = box.shape && box.algorithm === 'tx' ? readBoxText(box, source.context) : undefined;
    if (!text) continue;
    texts.set(box, text);
    for (const [type, size] of saidSizes(text)) box.said.set(type, size);
  }
  const looks = readLooks(source.colors, source.style, environment.colors), styles = new Map<string, ShapeStyle>();
  solve(root, texts, width, height, environment, ({ label }) => {
    let style = styles.get(label);
    if (!style) styles.set(label, style = looks.of(label, 0, 1).style ?? {});
    return style;
  });
  return { root, texts };
}
