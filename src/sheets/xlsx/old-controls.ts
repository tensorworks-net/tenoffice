// Controls and embedded objects as Excel 2007 has them, which all later versions still read: shapes in the sheet's VML,
// where the notes are too. Excel 2010 and later write them there as well, and beside it as DrawingML and parts of their own;
// even then the picture of how an ActiveX control or an object looked last is only in the VML.
import { readTarget, type ReadContext, type WriteContext } from '../../core/drawing/ooxml/context.ts';
import type { Drawing, ImageFill, Shape } from '../../core/drawing/model.ts';
import { type Color, type ColorContext, resolveColor, toHex } from '../../core/color.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import {
  attribute, child, elements, isElement, parseXml, serialize, textContent, xml, XmlError, type XmlElement, type XmlNode,
} from '../../core/package/xml.ts';
import { length, readHtml, readStyle, VmlReader, type VmlDrawing, type VmlStyle } from '../../core/ole/vml/index.ts';
import { fromPixels } from '../../core/units.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import type { ExternalBook, SheetAnchor, SheetDrawing } from '../model.ts';
import { readAnchor, withoutNotes, writeAnchor } from './comments.ts';
import { macroName, macroReference, writePoint } from './drawings.ts';
import { escape } from './fields.ts';

const CLIENT = 'xvml:ClientData', SHAPE = '_x0000_t201', GROUP = 'v:group', NUMBERED = /^_x0000_s\d+$/;
// What DrawingML has of the shape in VML it goes with: controls and objects, and pictures of cells.
const COMPATIBLE = /<a14:(?:compatExt|cameraTool)\b[^<>]*? spid="(_x0000_s\d+)"/;

const capital = (name: string): string => name[0]!.toUpperCase() + name.slice(1);

// ---- settings: x14:formControlPr in the model, elements of x:ClientData here ----

const KINDS: Readonly<Record<string, string>> = {
  Button: 'Button', Checkbox: 'CheckBox', Dialog: 'Dialog', Drop: 'Drop', Edit: 'EditBox', GBox: 'GBox', Label: 'Label',
  List: 'List', Radio: 'Radio', Scroll: 'Scroll', Spin: 'Spin',
};
const FLAGS = ['colored', 'firstButton', 'horiz', 'justLastX', 'multiLine', 'noThreeD', 'noThreeD2'] as const;
const TEXTS = [
  'dropLines', 'dx', 'fmlaGroup', 'fmlaLink', 'fmlaRange', 'fmlaTxbx', 'inc', 'max', 'min', 'multiSel', 'page', 'sel', 'val',
  'widthMin',
] as const;
const FLAGS_OTHERWISE = { verticalBar: 'VScroll', passwordEdit: 'SecretEdit' } as const;
// Values that have other names, with those there: the first of each is what counts where nothing is said.
const CHOICES: Readonly<Record<string, readonly [element: string, values: Readonly<Record<string, string>>]>> = {
  checked: ['Checked', { 0: 'Unchecked', 1: 'Checked', 2: 'Mixed' }],
  dropStyle: ['DropStyle', { Combo: 'combo', ComboEdit: 'comboedit', Simple: 'simple' }],
  seltype: ['SelType', { Single: 'single', Multi: 'multi', Extend: 'extended' }],
  textHAlign: ['TextHAlign', { Left: 'left', Center: 'center', Right: 'right', Justify: 'justify', Distributed: 'distributed' }],
  textVAlign: ['TextVAlign', { Top: 'top', Center: 'center', Bottom: 'bottom', Justify: 'justify', Distributed: 'distributed' }],
  editVal: ['VTEdit', { Text: 'text', Integer: 'integer', Number: 'number', Reference: 'reference', Formula: 'formula' }],
};
const SETTINGS: ReadonlySet<string> = new Set([
  'LockText', ...[...FLAGS, ...TEXTS].map(capital), ...Object.values(FLAGS_OTHERWISE),
  ...Object.values(CHOICES).map(([element]) => element),
]);
const isNo = (text: string): boolean => /^(?:f|0)/i.test(text);

function readSettings(kind: string, data: XmlElement): string {
  const found = new Map([...elements(data)].map((element) =>
    [element.name.slice(CLIENT.indexOf(':') + 1), textContent(element).trim()]));
  const settings: Record<string, string> = { objectType: kind };
  const flag = (name: string, element: string): void => {
    if (found.has(element) && !isNo(found.get(element)!)) setEntry(settings, name, '1');
  };
  for (const name of FLAGS) flag(name, capital(name));
  for (const [name, element] of Object.entries(FLAGS_OTHERWISE)) flag(name, element);
  for (const name of TEXTS) if (found.get(capital(name))) settings[name] = escape(found.get(capital(name))!);
  for (const [name, [element, values]] of Object.entries(CHOICES)) {
    const value = entryOf(values, found.get(element) ?? '');
    if (value && value !== Object.values(values)[0]) setEntry(settings, name, value);
  }
  if (!isNo(found.get('LockText') ?? '')) settings['lockText'] = '1';
  return serialize(xml('x14:formControlPr', settings));
}

function writeSettings({ attributes }: XmlElement): XmlElement[] {
  const isOn = (name: string): boolean => {
    const value = entryOf(attributes, name);
    return value !== undefined && !isNo(value);
  };
  const one = (name: string, value?: string): XmlElement => xml(`xvml:${name}`, null, value);
  return [
    ...(isOn('lockText') ? [] : [one('LockText', 'False')]), ...FLAGS.filter(isOn).map((name) => one(capital(name))),
    ...Object.entries(FLAGS_OTHERWISE).filter(([name]) => isOn(name)).map(([, element]) => one(element)),
    ...TEXTS.flatMap((name) => (attributes[name] ? [one(capital(name), attributes[name])] : [])),
    ...Object.entries(CHOICES).flatMap(([name, [element, values]]) => {
      const value = Object.entries(values).find(([, ours]) => ours === entryOf(attributes, name))?.[0];
      return value ? [one(element, value)] : [];
    }),
  ];
}

// ---- reading ----

// The drawings of a sheet with the pictures that its VML has of them, and with what only the VML has. `controls` has the
// settings of ActiveX controls by the number of the shape.
export function withOldControls(
  drawings: readonly SheetDrawing[], vml: XmlElement | undefined, controls: ReadonlyMap<string, string>, context: ReadContext,
): SheetDrawing[] {
  const shapes = vml && withoutNotes(vml);
  if (!shapes) return [...drawings];
  const old = new Map(new VmlReader(context).read(shapes).flatMap((one) => {
    const id = idOf(one.element);
    return id ? [[id, one] as const] : [];
  }));
  const known = drawings.map((item) => {
    const id = compatibleId(item.drawing), one = id === undefined ? undefined : old.get(id);
    return one?.drawing.type === 'picture' && item.drawing.type !== 'picture' ? { ...item, image: one.drawing.image } : item;
  });
  const drawn = new Set(drawings.flatMap(({ drawing }) => compatibleIds(drawing)));
  const others = [...old].filter(([, { element }]) => isShown(element) && !idsIn(element).some((id) => drawn.has(id)));
  return [...known, ...others.map(([id, one]) => toDrawing(id, one, controls.get(numberOf(id))))];
}

const idOf = (shape: XmlElement): string | undefined =>
  [attribute(shape, 'o:spid'), attribute(shape, 'id')].find((id) => id !== undefined && NUMBERED.test(id));
const anchorOf = (shape: XmlElement): string =>
  textContent(child(shape, CLIENT, 'xvml:Anchor')).split(/[\s,]+/).filter(Boolean).join(',');

// The shapes in the VML that a drawing goes with: a group has one for each of its controls.
const compatibleId = ({ extra }: Drawing): string | undefined => COMPATIBLE.exec(extra ?? '')?.[1];
const compatibleIds = (drawing: Drawing): string[] =>
  [compatibleId(drawing) ?? [], drawing.type === 'group' ? drawing.children.flatMap(compatibleIds) : []].flat();

// The number of a shape in the VML and those of the shapes in it.
const idsIn = (shape: XmlElement): string[] =>
  [idOf(shape) ?? [], shape.name === GROUP ? [...elements(shape)].flatMap(idsIn) : []].flat();

const numberOf = (id: string): string => /(?<!\d)\d+$/.exec(id)![0];

function objectsIn(list: XmlElement, externals: readonly ExternalBook[]) {
  const byId = new Map<string, XmlElement>();
  for (const item of elements(list)) {
    const object = item.name === 'x:oleObject' ? item : child(item, 'mc:Choice', 'x:oleObject') ?? child(item, 'mc:Fallback', 'x:oleObject');
    const id = attribute(object, 'shapeId');
    if (id && object) byId.set(id, object);
  }
  return (drawing: Shape) => {
    const vml = compatibleId(drawing) ?? drawing.id;
    const object = NUMBERED.test(vml) && byId.get(numberOf(vml));
    if (!object) return undefined;
    const { progId, dvAspect, link } = object.attributes;
    const index = /^\[(\d+)\]!/.exec(link ?? ''), external = index && externals[Number(index[1]) - 1];
    return { object, progId, icon: dvAspect === 'DVASPECT_ICON', url: external?.kind === 'ole' ? external.target : undefined };
  };
}

// The object belongs to the sheet. Keep Excel's original hidden shape for
// the return trip, including any compatibility extensions and VML identity.
export function withObjects(
  placed: SheetDrawing[], list: XmlElement, externals: readonly ExternalBook[], context: ReadContext,
): SheetDrawing[] {
  const find = objectsIn(list, externals);
  return placed.map((item) => {
    const { drawing, image: cached, ...rest } = item;
    if (drawing.type !== 'shape') return item;
    const found = find(drawing);
    if (!found) return item;
    const { object, progId, icon } = found;
    const target = readTarget(attribute(object, 'r:id'), context), url = found.url ?? target.url;
    if (!target.media && !url) return item;
    const preview = cached?.media ? undefined : readTarget(attribute(child(object, 'x:objectPr'), 'r:id'), context).media;
    const image = preview ? { type: 'image' as const, media: preview } : cached?.media || cached?.url ? cached : undefined;
    const { id, name, frame, description } = drawing;
    return { ...rest, ...(image && { image }), drawing: {
      type: 'object', id, ...(name && { name }), ...(frame && { frame }), ...(description && { description }), instead: drawing,
      ...(progId && { program: progId }), ...(icon && { icon: true }), ...(target.media && { data: target.media }),
      ...(url && { url }), ...(image && { image }),
    } };
  });
}

// Only reuse the original sheet entry and its preview if they still describe this object.
export function originalObjects(
  items: readonly SheetDrawing[], list: XmlElement | undefined, externals: readonly ExternalBook[], context: WriteContext,
): readonly SheetDrawing[] {
  if (!list) return items;
  const find = objectsIn(list, externals);
  return items.map((item) => {
    const { drawing } = item;
    if (drawing.type !== 'object' || !drawing.instead || drawing.instead.id !== drawing.id) return item;
    const given = find(drawing.instead);
    if (!given || given.progId !== drawing.program || given.icon !== !!drawing.icon || drawing.name !== drawing.instead.name ||
        item.image?.media !== drawing.image?.media) return item;
    const relation = context.package.relationship(context.source, attribute(given.object, 'r:id'));
    const unchanged = drawing.data ? relation && relation.target === context.media.add(drawing.data)
      : drawing.url && drawing.url === (given.url ?? (relation?.external && relation.target));
    return unchanged ? { ...item, drawing: drawing.instead } : item;
  });
}

// Controls and pictures, and groups of them. Not those that are hidden, or in no place.
const isShown = (shape: XmlElement): boolean => isSeen(shape) && anchorIn(shape) !== undefined;
const isSeen = (shape: XmlElement): boolean =>
  (shape.name === GROUP
    ? [...elements(shape)].some(isSeen)
    : entryOf(KINDS, attribute(child(shape, CLIENT), 'ObjectType') ?? '') !== undefined ||
      child(shape, 'v:imagedata') !== undefined) && !/visibility\s*:\s*hidden/i.test(attribute(shape, 'style') ?? '');

// Of a group only the style says where it is.
const anchorIn = (shape: XmlElement): SheetAnchor | undefined =>
  readAnchor(anchorOf(shape)) ?? (shape.name === GROUP ? placeIn(readStyle(attribute(shape, 'style'))) : undefined);
function placeIn(style: VmlStyle) {
  const at = (name: string): number => length(style.get(name), 'px') ?? 0;
  return { x: at('left') + at('margin-left'), y: at('top') + at('margin-top'), width: at('width'), height: at('height') };
}

function toDrawing(id: string, { drawing, element }: VmlDrawing, settings: string | undefined): SheetDrawing {
  const data = child(element, CLIENT);
  const has = (name: string): boolean => {
    const found = child(data, `xvml:${name}`);
    return found !== undefined && !isNo(textContent(found).trim());
  };
  const kind = entryOf(KINDS, attribute(data, 'ObjectType') ?? ''),
    control = settings ?? (kind && data && readSettings(kind, data));
  const macro = macroName(textContent(child(data, 'xvml:FmlaMacro')).trim());
  const { width = 0, height = 0 } = drawing.frame ?? {};
  const image: ImageFill | undefined = drawing.type === 'picture' ? drawing.image : undefined;
  const frame = { x: 0, y: 0, width, height };
  const shape: Drawing = drawing.type === 'group' ? { ...drawing, id, frame } : {
    ...(drawing.type === 'shape' ? drawing : { type: 'shape', ...(drawing.name && { name: drawing.name }) }), id,
    frame, hidden: true, geometry: { preset: 'rect' },
  };
  return {
    anchor: anchorIn(element)!, drawing: shape,
    // These say that it does not do so
    ...(has('SizeWithCells') && { move: has('MoveWithCells') ? 'absolute' : 'oneCell' }),
    ...(child(data, 'xvml:PrintObject') && !has('PrintObject') && { printed: false }), ...(macro && { macro }),
    ...(control && { control }), ...(image && { image }),
  };
}

// ---- writing ----

export interface SplitDrawings {
  readonly drawn: readonly SheetDrawing[]; // that go into the DrawingML
  readonly vml: XmlElement | undefined;    // what is in the VML beside notes; `vml` itself if nothing has changed
  readonly gone: ReadonlySet<string>;      // the numbers of shapes that were in the VML and are no drawing any more
  readonly moved: ReadonlyMap<string, SheetAnchor>; // where others are now, by their numbers
}

// Which drawings are in the VML: those that came from there, and form controls that another format had. `sheet` is its number.
export function splitDrawings(
  drawings: readonly SheetDrawing[], vml: XmlElement | undefined, sheet: number, colors: ColorContext,
): SplitDrawings {
  const old = new Map([...elements(vml)].flatMap((shape) => {
    const id = idOf(shape);
    return id ? [[id, shape] as const] : [];
  }));
  const kept = new Set<string>(), changed = new Map<XmlElement, XmlElement>(), moved = new Map<string, SheetAnchor>();
  const added: XmlElement[] = [], drawn: SheetDrawing[] = [];
  let next = sheet * 1024;
  for (const item of drawings) {
    const { drawing, control, image } = item, { type } = drawing;
    const isOld = (type === 'shape' || type === 'group') && old.has(drawing.id);
    const id = isOld ? drawing.id : compatibleId(drawing);
    for (const drawnToo of compatibleIds(drawing)) kept.add(drawnToo);
    const shape = id === undefined ? undefined : old.get(id);
    const settings = control === undefined || id !== undefined ? undefined : settingsOf(control);
    if (shape) {
      const now = isOld ? withContents(shape, item, colors) : shape, after = withPlace(now, item.anchor);
      kept.add(id!);
      if (after !== now && 'to' in item.anchor) moved.set(numberOf(id!), item.anchor);
      if (after !== shape) changed.set(shape, after);
    }
    if (settings) {
      do next++; while (old.has(`_x0000_s${next}`));
      added.push(writeControl(item, `_x0000_s${next}`, settings, colors));
    } else if (!isOld) drawn.push(image && !shape && type !== 'object' ? { ...item, drawing: withImage(item, image) } : item);
  }
  const lost = [...old.values()].filter((shape) => isShown(shape) && !idsIn(shape).some((id) => kept.has(id)));
  const gone = new Set(lost.flatMap(idsIn));
  if (!added.length && !gone.size && !changed.size) return { drawn, vml, gone, moved };
  const others = [...elements(vml)].filter((shape) => !gone.has(idOf(shape) ?? '')).map((shape) => changed.get(shape) ?? shape);
  const type = added.length > 0 && !others.some((shape) => attribute(shape, 'id') === SHAPE) && TYPE;
  return { drawn, vml: withoutNotes(xml('xml', vml?.attributes, others, type, added)), gone: new Set([...gone].map(numberOf)), moved };
}

// The sheet's own lists of controls and embedded objects, which say again where they are.
export function withoutControls(
  sheet: XmlElement, gone: ReadonlySet<string>, moved: ReadonlyMap<string, SheetAnchor>,
): XmlElement {
  if (!gone.size && !moved.size) return sheet;
  const visit = (element: XmlElement, anchor?: SheetAnchor): XmlElement | undefined => {
    const id = LISTED.has(element.name) ? attribute(element, 'shapeId') ?? '' : '';
    if (gone.has(id)) return undefined;
    if (anchor && 'to' in anchor && element.name === 'x:anchor') {
      return { ...element, children: [writePoint('x:from', anchor.from), writePoint('x:to', anchor.to)] };
    }
    const children = element.children.flatMap((node): readonly XmlNode[] => {
      const now = isElement(node) ? visit(node, moved.get(id) ?? anchor) : node;
      return now === undefined ? [] : [now];
    });
    return WRAPPERS.has(element.name) && element.children.length > 0 && !children.some((node) => isElement(node)) ? undefined
      : { ...element, children };
  };
  return {
    ...sheet,
    children: sheet.children.flatMap((node): readonly XmlNode[] => {
      const now = isElement(node) && WRAPPERS.has(node.name) ? visit(node) : node;
      return now === undefined ? [] : [now];
    }),
  };
}
const LISTED: ReadonlySet<string> = new Set(['x:control', 'x:oleObject']);
const WRAPPERS: ReadonlySet<string> = new Set(['x:controls', 'x:oleObjects', 'mc:AlternateContent', 'mc:Choice', 'mc:Fallback']);

function settingsOf(control: string): XmlElement | undefined {
  try {
    const settings = parseXml(control);
    return settings.name === 'x14:formControlPr' && Object.values(KINDS).includes(settings.attributes['objectType'] ?? '')
      ? settings : undefined;
  } catch (error) {
    if (error instanceof XmlError) return undefined;
    throw error;
  }
}

const TYPE = xml('v:shapetype', { id: SHAPE, coordsize: '21600,21600', 'o:spt': 201, path: 'm,l,21600r21600,l21600,xe' },
  xml('v:stroke', { joinstyle: 'miter' }),
  xml('v:path', { shadowok: 'f', 'o:extrusionok': 'f', strokeok: 'f', fillok: 'f', 'o:connecttype': 'rect' }),
  xml('o:lock', { 'v:ext': 'edit', shapetype: 't' }));

const replaced = (element: XmlElement, name: string, by: readonly XmlNode[]): XmlElement =>
  ({ ...element, children: element.children.flatMap((node) => (isElement(node) && node.name === name ? by : [node])) });

function withPlace(shape: XmlElement, anchor: SheetAnchor): XmlElement {
  const text = writeAnchor(anchor, 0, 0), data = child(shape, CLIENT);
  if (shape.name === GROUP && !data) return withGroupPlace(shape, anchor);
  if (!data || !('to' in anchor) || text.replaceAll(' ', '') === anchorOf(shape)) return shape;
  return replaced(shape, CLIENT, [replaced(data, 'xvml:Anchor', [xml('xvml:Anchor', null, text)])]);
}

function withGroupPlace(group: XmlElement, anchor: SheetAnchor): XmlElement {
  if ('from' in anchor) {
    const data = xml(CLIENT, { ObjectType: 'Group' }, xml('xvml:Anchor', null, writeAnchor(anchor, 0, 0)));
    return { ...group, children: [...group.children, data] };
  }
  const known = readStyle(attribute(group, 'style')), now = placeIn(known);
  const { left: _, top: __, ...style } = Object.fromEntries(known);
  if (now.x === anchor.x && now.y === anchor.y && now.width === anchor.width && now.height === anchor.height) return group;
  const place = { 'margin-left': anchor.x, 'margin-top': anchor.y, width: anchor.width, height: anchor.height };
  const all = { ...style, ...Object.fromEntries(Object.entries(place).map(([name, value]) => [name, `${round(value)}pt`])) };
  const text = Object.entries(all).map(([name, value]) => `${name}:${value}`).join(';');
  return { ...group, attributes: { ...group.attributes, style: text } };
}

// With the text and the settings of now, if others are there.
function withContents(shape: XmlElement, { drawing, control }: SheetDrawing, colors: ColorContext): XmlElement {
  if (shape.name === GROUP) return shape;
  const box = child(shape, 'v:textbox'), text = drawing.type === 'shape' ? drawing.text : undefined, data = child(shape, CLIENT)!;
  const kind = entryOf(KINDS, attribute(data, 'ObjectType') ?? '');
  const written = JSON.stringify(box && readHtml(box)) === JSON.stringify(text) ? shape
    : box ? replaced(shape, 'v:textbox', text ? [writeHtml(text, colors)] : [])
    : { ...shape, children: [writeHtml(text!, colors), ...shape.children] };
  const settings = kind && control !== undefined && control !== readSettings(kind, data) ? settingsOf(control) : undefined;
  if (!settings) return written;
  const rest = data.children.filter((node) => !isElement(node) || !SETTINGS.has(node.name.slice(5)));
  return replaced(written, CLIENT, [{ ...data, children: [...rest, ...writeSettings(settings)] }]);
}

const withImage = ({ drawing: { type: _, hidden: __, ...rest } }: SheetDrawing, image: ImageFill): SheetDrawing['drawing'] =>
  ({ ...rest, type: 'picture', image }) as SheetDrawing['drawing'];

function writeControl(
  { anchor, drawing, move, printed, macro }: SheetDrawing, id: string, settings: XmlElement, colors: ColorContext,
): XmlElement {
  const { fill, line, text }: Partial<Shape> = drawing.type === 'shape' ? drawing : {};
  const kind = Object.entries(KINDS).find(([, ours]) => ours === settings.attributes['objectType'])![0];
  const { width = 0, height = 0 } = drawing.frame ?? {}, filled = fill?.type === 'solid' ? fill.color : undefined;
  const lined = line?.fill?.type === 'solid' ? line.fill.color : undefined;
  const places = 'to' in anchor ? writeAnchor(anchor, 0, 0)
    : [0, 0, 0, 0, 0, Math.round(fromPixels(width)), 0, Math.round(fromPixels(height))].join(', ');
  return xml(
    'v:shape',
    {
      id,
      ...(drawing.name && {
        'o:spid': id,
        'id': drawing.name.replace(/[^\w.-]/gu, (letter) => `_x${letter.charCodeAt(0).toString(16).padStart(4, '0')}_`),
      }),
      'type': `#${SHAPE}`,
      'style': `position:absolute;margin-left:0;margin-top:0;width:${round(width)}pt;height:${round(height)}pt;z-index:1;mso-wrap-style:tight`,
      ...(filled ? { fillcolor: hex(filled, colors) } : { filled: 'f' }),
      ...(lined ? { strokecolor: hex(lined, colors) } : { stroked: 'f' }),
      'o:insetmode': 'auto',
    },
    (filled || lined) && xml('v:path', { shadowok: 't', strokeok: 't', fillok: 't' }),
    xml('o:lock', { 'v:ext': 'edit', 'rotation': 't' }),
    text && writeHtml(text, colors),
    xml(
      CLIENT,
      { ObjectType: kind },
      move === 'absolute' && xml('xvml:MoveWithCells'),
      move && move !== 'twoCell' && xml('xvml:SizeWithCells'),
      xml('xvml:Anchor', null, places),
      printed === false && xml('xvml:PrintObject', null, 'False'),
      macro && xml('xvml:FmlaMacro', null, escape(macroReference(macro))),
      !filled && xml('xvml:AutoFill', null, 'False'),
      !lined && xml('xvml:AutoLine', null, 'False'),
      writeSettings(settings),
    ),
  );
}
const round = (points: number): number => Math.round(points * 100) / 100;
const hex = (color: Color, colors: ColorContext): string => `#${toHex(resolveColor(color, colors)).toLowerCase()}`;

function writeHtml(text: RichText, colors: ColorContext): XmlElement {
  const font = ({ font, size = 8, color }: CharacterProps): Record<string, string> => ({
    face: escape(font?.latin ?? 'Tahoma'), size: String(Math.round(size * 20)),
    color: color && !('auto' in color) ? hex(color, colors) : 'auto',
  });
  const styled = (content: string, { bold, italic, underline, ...rest }: CharacterProps): XmlElement => {
    let element = xml('font', font(rest), escape(content));
    if (underline && underline !== 'none') element = xml('u', null, element);
    if (italic) element = xml('i', null, element);
    return bold ? xml('b', null, element) : element;
  };
  return xml('v:textbox', { style: 'mso-direction-alt:auto', 'o:singleclick': 'f' },
    text.blocks.filter(isParagraph).map(({ content, props }) =>
      xml('div', { style: `text-align:${props.align === 'center' || props.align === 'right' ? props.align : 'left'}` },
        content.flatMap((one) => (one.text === undefined ? [] : [styled(one.text, one.props)])))));
}
