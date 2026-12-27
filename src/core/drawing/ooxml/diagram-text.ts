// What Office's own drawing of a diagram does not say: the color of its texts. The style of a shape there has the color
// that its kind of box has in general, white as a rule; the one that shows is in the diagram's colors, under the label of
// the box that holds the text. So it is in the pictures that PowerPoint saved of such slides.
import { toLinear } from '../../math/linear/write.ts';
import { readEquation } from '../../math/omml.ts';
import { child, elements, isElement, serialize, xml, type XmlElement } from '../../package/xml.ts';

export interface DiagramColors {
  readonly data: XmlElement | undefined;
  readonly layout: XmlElement | undefined;
  readonly colors: XmlElement | undefined;
}
type Settings = Readonly<Record<string, string>>;

// The tree of shapes, each with the color of its text in its style. `a:solidFill` in the text still has the last word.
export function withTextColors(shapes: XmlElement, { data, layout, colors }: DiagramColors): XmlElement {
  const boxes = new Map<string, Settings>(), byNode = new Map<string, Settings[]>(), lists = new Map<string, readonly XmlElement[]>(), styled = new Set<string>();
  for (const point of elements(child(data, 'dgm:ptLst'), 'dgm:pt')) {
    const settings = child(point, 'dgm:prSet')?.attributes;
    if (child(point, 'dgm:prSet', 'dgm:style')) styled.add(point.attributes['modelId'] ?? '');
    if (point.attributes['type'] !== 'pres' || !settings) continue;
    const node = settings['presAssocID'] ?? '', others = byNode.get(node);
    boxes.set(point.attributes['modelId'] ?? '', settings);
    if (others) others.push(settings); else byNode.set(node, [settings]);
  }
  for (const label of elements(colors, 'dgm:styleLbl')) lists.set(label.attributes['name'] ?? '', [...elements(child(label, 'dgm:txFillClrLst'))]);
  if (!boxes.size || !lists.size) return shapes;

  // A shape may be drawn with the text of another box that belongs to the same node and has no shape of its own.
  const withText = textBoxes(layout), holds = ({ presName = '' }: Settings): boolean => withText.has(presName);
  const colorOf = (id: string): XmlElement | undefined => {
    const own = boxes.get(id);
    if (styled.has(id) || styled.has(own?.['presAssocID'] ?? '')) return undefined; // somebody chose its style, and that is in the drawing
    const box = own && !holds(own) ? byNode.get(own['presAssocID'] ?? '')?.find(holds) ?? own : own;
    const list = lists.get(box?.['presStyleLbl'] ?? '');
    return list?.[Number(box?.['presStyleIdx'] ?? 0) % list.length];
  };
  return changed(shapes, 'dsp:sp', (shape) => {
    const color = colorOf(shape.attributes['modelId'] ?? '');
    return color ? changed(shape, 'dsp:style', (style) => changed(style, 'a:fontRef', (font) => ({ ...font, children: [color] }))) : shape;
  });
}

// The same element with its children of a name changed.
export const changed = (parent: XmlElement, name: string, change: (element: XmlElement) => XmlElement): XmlElement =>
  ({ ...parent, children: parent.children.map((node) => (isElement(node) && node.name === name ? change(node) : node)) });

// In the data PowerPoint gives the whole point again for readers before Office 2010. In the drawing
// keep the same box and supply a text alternative only for the equation.
const choice = (given: XmlElement, fallback: XmlElement): XmlElement =>
  xml('mc:AlternateContent', null, xml('mc:Choice', { Requires: 'a14' }, given), xml('mc:Fallback', null, fallback));

export function formulaText(body: XmlElement, inline = true): XmlElement {
  if (!elements(body, 'a:p').some((p) => child(p, 'a14:m'))) return body;
  return changed(body, 'a:p', (p) => changed(p, 'a14:m', (math) => {
    const text = math.children.map((one) => toLinear(readEquation(isElement(one) ? one : serialize(one)))).join('');
    const run = xml('a:r', null, xml('a:t', null, text));
    return inline ? choice(math, run) : run;
  }));
}

export const withFormulaPoints = (data: XmlElement): XmlElement =>
  changed(data, 'dgm:ptLst', (list) => changed(list, 'dgm:pt', (point) => {
    const body = child(point, 'dgm:t'), fallback = body && formulaText(body, false);
    return fallback && fallback !== body ? choice(point, changed(point, 'dgm:t', () => fallback)) : point;
  }));

export function withFormulaShapes(drawing: XmlElement): XmlElement {
  let found = false;
  const result = changed(drawing, 'dsp:spTree', (tree) => changed(tree, 'dsp:sp', (shape) =>
    changed(shape, 'dsp:txBody', (body) => {
      const next = formulaText(body);
      if (next !== body) found = true;
      return next;
    })));
  return found ? result : drawing;
}

// The names of the boxes that a layout fills with text.
function textBoxes(layout: XmlElement | undefined): ReadonlySet<string> {
  const names = new Set<string>();
  const walk = (parent: XmlElement, box: string): void => {
    for (const element of elements(parent)) {
      if (element.name === 'dgm:alg' && element.attributes['type'] === 'tx') names.add(box);
      walk(element, element.name === 'dgm:layoutNode' ? element.attributes['name'] ?? '' : box);
    }
  };
  if (layout) walk(layout, '');
  return names;
}
