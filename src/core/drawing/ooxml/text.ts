// Text in shapes, tables and charts: a body (p:txBody, xdr:txBody, c:rich…) holds a:bodyPr, a:lstStyle and paragraphs.
import { entryOf } from '../../entries.ts';
import { equal } from '../../equal.ts';
import { mergeLevel } from '../list-style.ts';
import type { ListStyle, TextBody, TextField, TextLevel, TextMath } from '../model.ts';
import { dressed } from '../../math/dressed.ts';
import { chooseAlternates } from '../../package/opc.ts';
import { readKept } from '../../package/kept.ts';
import { attribute, child, elements, serialize, textContent, xml, type XmlElement, type XmlNode } from '../../package/xml.ts';
import type { Bullet, CharacterProps, FontLooks, FontNames, LineSpacing, ParagraphProps, Spacing, TabStop } from '../../text/properties.ts';
import { embedded, isEmpty, isParagraph, LINE_BREAK, paragraph, run, type Inline, type Paragraph, type RichText } from '../../text/text.ts';
import { readColor, writeColor } from './color.ts';
import { keepXml, readTarget, relateMedia, restoreXml, type ReadContext, type WriteContext } from './context.ts';
import { readEffects, writeEffects } from './effects.ts';
import { leftover, withExtra } from './extra.ts';
import { readFill, writeFill } from './fill.ts';
import { readFace, writeFace } from './fonts.ts';
import { readAdjustments, writeAdjustments } from './geometry.ts';
import { readLine, writeLine } from './line.ts';
import { readLink, writeLink } from './link.ts';
import { readScene, writeScene } from './scene.ts';
import { angle, bool, defined, fraction, hundredths, length, localName, number, toAngle, toFraction, toHundredths, toLength, unlessEmpty, words } from './values.ts';

// Of a field that has none, as in old presentations. It may be the same for all, but PowerPoint does not take one of zeros.
const SOME_ID = '{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}';

export interface ShapeText {
  readonly text: RichText;
  readonly body: TextBody;
  readonly listStyle?: ListStyle;
}

// PowerPoint offers a whole shape again without its formulas; others do it with the formula alone, inside of the text.
const FORMULAS: ReadonlySet<string> = new Set(['a14']);

export function readText(written: XmlElement, context: ReadContext): ShapeText {
  const element = chooseAlternates(written, FORMULAS), paragraphs = [...elements(element, 'a:p')].map((p) => readParagraph(p, context));
  const listStyle = readListStyle(child(element, 'a:lstStyle'), context);
  return {
    text: { blocks: paragraphs.length ? paragraphs : [paragraph()] },
    body: readBody(child(element, 'a:bodyPr'), context),
    ...(listStyle && { listStyle }),
  };
}

export function writeText(value: { readonly text?: RichText; readonly body?: TextBody; readonly listStyle?: ListStyle }, name: string, context: WriteContext): XmlElement {
  const paragraphs = (value.text?.blocks ?? []).filter(isParagraph);
  return xml(name, null,
    writeBody(value.body ?? {}, 'a:bodyPr', context),
    writeListStyle(value.listStyle, 'a:lstStyle', context),
    (paragraphs.length ? paragraphs : [paragraph()]).map((block) => writeParagraph(block, context)));
}

// ---- the body ----

const DIRECTION = words({
  horz: 'horizontal', vert: 'rotated90', vert270: 'rotated270', eaVert: 'eastAsian', mongolianVert: 'mongolian', wordArtVert: 'stacked', wordArtVertRtl: 'stackedRtl',
});
const ANCHOR = words({ t: 'top', ctr: 'center', b: 'bottom', just: 'justify', dist: 'distribute' });
const HORIZONTAL_OVERFLOW = words({ overflow: 'overflow', clip: 'clip' });
const VERTICAL_OVERFLOW = words({ overflow: 'overflow', clip: 'clip', ellipsis: 'ellipsis' });

// a:bodyPr or wps:bodyPr
export function readBody(element: XmlElement | undefined, context: ReadContext): TextBody {
  const get = (name: string): string | undefined => attribute(element, name);
  const warp = child(element, 'a:prstTxWarp'), wrap = get('wrap');
  return defined<TextBody>({
    insetLeft: length(get('lIns')),
    insetTop: length(get('tIns')),
    insetRight: length(get('rIns')),
    insetBottom: length(get('bIns')),
    anchor: ANCHOR.read(get('anchor')),
    anchorCenter: bool(get('anchorCtr')),
    wrap: wrap === undefined ? undefined : wrap !== 'none',
    direction: DIRECTION.read(get('vert')),
    rotation: angle(get('rot')),
    upright: bool(get('upright')),
    columns: number(get('numCol')),
    columnGap: length(get('spcCol')),
    columnsRtl: bool(get('rtlCol')),
    fit: readFit(element),
    spaceFirstLast: bool(get('spcFirstLastPara')),
    fromWordArt: bool(get('fromWordArt')) || undefined,
    horizontalOverflow: HORIZONTAL_OVERFLOW.read(get('horzOverflow')),
    verticalOverflow: VERTICAL_OVERFLOW.read(get('vertOverflow')),
    warp: warp && defined<NonNullable<TextBody['warp']>>({ preset: attribute(warp, 'prst') ?? 'textNoShape', adjust: readAdjustments(child(warp, 'a:avLst')) }),
    scene3d: readScene(element),
    flat: child(element, 'a:flatTx') !== undefined || undefined,
    extra: leftover(element, context),
  });
}

function readFit(element: XmlElement | undefined): TextBody['fit'] {
  const shrink = child(element, 'a:normAutofit');
  if (shrink) {
    const reduction = fraction(attribute(shrink, 'lnSpcReduction'));
    return defined<Extract<TextBody['fit'], { type: 'text' }>>({
      type: 'text', scale: fraction(attribute(shrink, 'fontScale')), spacing: reduction === undefined ? undefined : 1 - reduction,
    });
  }
  return child(element, 'a:spAutoFit') ? { type: 'shape' } : child(element, 'a:noAutofit') ? { type: 'none' } : undefined;
}

export function writeBody(body: TextBody, name: string, context: WriteContext): XmlElement {
  const { fit, warp } = body;
  return withExtra(xml(name, {
    rot: toAngle(body.rotation),
    spcFirstLastPara: body.spaceFirstLast,
    fromWordArt: body.fromWordArt,
    vertOverflow: VERTICAL_OVERFLOW.write(body.verticalOverflow),
    horzOverflow: HORIZONTAL_OVERFLOW.write(body.horizontalOverflow),
    vert: DIRECTION.write(body.direction),
    wrap: body.wrap === undefined ? undefined : body.wrap ? 'square' : 'none',
    lIns: toLength(body.insetLeft), tIns: toLength(body.insetTop), rIns: toLength(body.insetRight), bIns: toLength(body.insetBottom),
    numCol: body.columns, spcCol: toLength(body.columnGap), rtlCol: body.columnsRtl,
    anchor: ANCHOR.write(body.anchor), anchorCtr: body.anchorCenter, upright: body.upright,
  },
    warp && xml('a:prstTxWarp', { prst: warp.preset }, writeAdjustments(warp.adjust)),
    fit?.type === 'none' && xml('a:noAutofit'),
    fit?.type === 'shape' && xml('a:spAutoFit'),
    fit?.type === 'text' && xml('a:normAutofit', { fontScale: toFraction(fit.scale), lnSpcReduction: fit.spacing === undefined ? undefined : toFraction(1 - fit.spacing) }),
    writeScene(body.scene3d),
    body.flat && xml('a:flatTx')), body.extra, context);
}

// ---- list styles ----

// a:lstStyle, p:titleStyle, p:defaultTextStyle and the like: undefined if they say nothing.
export function readListStyle(element: XmlElement | undefined, context: ReadContext): ListStyle | undefined {
  if (!element?.children.length) return undefined; // as in nearly every shape and cell
  const level = (properties: XmlElement | undefined): TextLevel => {
    const own = readParagraphProps(properties, context), character = readCharacterProps(child(properties, 'a:defRPr'), context);
    return { ...(!isEmpty(own) && { paragraph: own }), ...(!isEmpty(character) && { character }) };
  };
  const levels = Array.from({ length: 9 }, (_, i) => level(child(element, `a:lvl${i + 1}pPr`)));
  while (levels.length && isEmpty(levels.at(-1)!)) levels.pop();
  // Office takes nothing from the defaults for all levels ([MS-OI29500] 2.1.1383), so they are only kept.
  const all = child(element, 'a:defPPr'), extra = all && (all.children.length || Object.keys(all.attributes).length) ? keepXml(all, context) : undefined;
  return extra || levels.length ? { levels, ...(extra && { extra }) } : undefined;
}

export function writeListStyle(style: ListStyle | undefined, name: string, context: WriteContext): XmlElement {
  const level = (value: TextLevel, element: string): XmlElement | undefined => (isEmpty(value) ? undefined : writeParagraphProps(value.paragraph ?? {}, element, context,
    value.character && writeCharacterProps(value.character, 'a:defRPr', context)));
  const { base, levels = [], extra } = style ?? {};
  return xml(name, null,
    extra && readKept(restoreXml(extra, context)),
    (base ? Array.from({ length: 9 }, (_, i) => mergeLevel(base, levels[i])) : levels).map((value, i) => level(value, `a:lvl${i + 1}pPr`)));
}

// ---- paragraphs ----

export function readParagraph(element: XmlElement, context: ReadContext): Paragraph {
  const content: Inline[] = [];
  const add = (text: string, props: CharacterProps): void => {
    const last = content.at(-1);
    if (last?.text !== undefined && equal(last.props, props)) content[content.length - 1] = run(last.text + text, last.props);
    else if (text) content.push(run(text, props));
  };
  for (const node of elements(element)) {
    const props = readCharacterProps(child(node, 'a:rPr'), context);
    if (node.name === 'a:r') add(cleanText(textContent(child(node, 'a:t'))), props);
    else if (node.name === 'a:br') add(LINE_BREAK, props);
    else if (node.name === 'a:fld') {
      const field: TextField = defined<TextField>({
        type: 'field', id: attribute(node, 'id'), field: attribute(node, 'type') ?? '', text: cleanText(textContent(child(node, 'a:t'))),
      });
      content.push(embedded(field, props));
    } else if (node.name === 'a14:m') {
      for (const math of elements(node)) {
        const value: TextMath = { type: 'math', omml: serialize(math), ...(math.name === 'm:oMathPara' && { display: true }) };
        content.push(embedded(value));
      }
    }
  }
  // Without anything in it, a paragraph may still have a run, of no text, that says what its text would look like.
  const mark = child(element, 'a:endParaRPr') ?? (content.length ? undefined : child([...elements(element, 'a:r')].at(-1), 'a:rPr'));
  return paragraph(content, readParagraphProps(child(element, 'a:pPr'), context), readCharacterProps(mark, context));
}

// Neither the end of a paragraph nor any other control character can be in a run: PowerPoint shows line ends as spaces.
const cleanText = (text: string): string => text.replace(/\r\n?|\n|_x000B_/g, LINE_BREAK).replace(/[\0-\x08\x0c-\x1f]/g, '');

export function writeParagraph(block: Paragraph, context: WriteContext): XmlElement {
  const properties = writeParagraphProps(block.props, 'a:pPr', context);
  const mark = block.mark && writeCharacterProps(block.mark, 'a:endParaRPr', context);
  return xml('a:p', null, properties.children.length || !isEmpty(properties.attributes) ? properties : undefined, block.content.flatMap((inline) => writeInline(inline, context)), mark);
}

function writeInline({ text, embed, props }: Inline, context: WriteContext): XmlNode[] {
  const formatted = (name: string, attributes: Record<string, string | undefined> | null, content?: string): XmlElement =>
    xml(name, attributes, !isEmpty(props) && writeCharacterProps(props, 'a:rPr', context), content !== undefined && xml('a:t', null, content));
  if (text !== undefined) {
    return text.split(/([\v\f\x0e])/).flatMap((piece) => (!piece ? [] : /[\v\f\x0e]/.test(piece) ? [formatted('a:br', null)] : [formatted('a:r', null, piece)]));
  }
  if (embed?.type === 'field') {
    const field = embed as TextField;
    return [formatted('a:fld', { id: field.id ?? SOME_ID, type: field.field || undefined }, context.fieldText?.(field) ?? field.text)];
  }
  return embed?.type === 'math' ? [xml('a14:m', null, { raw: dressed((embed as TextMath).omml, props) })] : [];
}

const ALIGN = words({ l: 'left', ctr: 'center', r: 'right', just: 'justify', justLow: 'justifyLow', dist: 'distribute', thaiDist: 'thaiDistribute' });
const VERTICAL_ALIGN = words({ auto: 'auto', t: 'top', ctr: 'center', base: 'baseline', b: 'bottom' });
const TAB = words({ l: 'start', ctr: 'center', r: 'end', dec: 'decimal' });

export function readParagraphProps(element: XmlElement | undefined, context: ReadContext): ParagraphProps {
  if (!element) return NONE;
  const get = (name: string): string | undefined => attribute(element, name);
  const tabs = child(element, 'a:tabLst'), latinBreak = bool(get('latinLnBrk'));
  const bullet = readBullet(element, context);
  const line = readSpacing(child(element, 'a:lnSpc'));
  return defined<ParagraphProps>({
    align: ALIGN.read(get('algn')),
    indentStart: length(get('marL')),
    indentEnd: length(get('marR')),
    indentFirst: length(get('indent')),
    level: number(get('lvl')) || undefined, // the first is meant anyway
    spaceBefore: readSpacing(child(element, 'a:spcBef')),
    spaceAfter: readSpacing(child(element, 'a:spcAft')),
    lineSpacing: line === undefined ? undefined : typeof line === 'number' ? { exactly: line } : { multiple: line.lines },
    tabs: tabs && [...elements(tabs, 'a:tab')].map((tab) => defined<TabStop>({ at: length(attribute(tab, 'pos')) ?? 0, align: TAB.read(attribute(tab, 'algn')) })),
    bullet: unlessEmpty(bullet),
    rtl: bool(get('rtl')),
    verticalAlign: VERTICAL_ALIGN.read(get('fontAlgn')),
    wordWrap: latinBreak === undefined ? undefined : !latinBreak,
    eastAsianLineBreak: bool(get('eaLnBrk')),
    hangingPunctuation: bool(get('hangingPunct')),
    defaultTabSize: length(get('defTabSz')),
    extra: leftover({ ...element, name: kindOf(element.name) }, context),
  });
}

const NONE = Object.freeze({});
// The properties of a level in a list style have those of its characters inside.
const kindOf = (name: string): string => (name === 'a:pPr' ? name : 'a:defPPr');

function readSpacing(element: XmlElement | undefined): number | { readonly lines: number } | undefined {
  const lines = fraction(attribute(child(element, 'a:spcPct'), 'val'));
  return lines === undefined ? hundredths(attribute(child(element, 'a:spcPts'), 'val')) : { lines };
}

export function writeParagraphProps(props: ParagraphProps, name: string, context: WriteContext, defaults?: XmlElement): XmlElement {
  // DrawingML permits a hanging first line but no negative margins. When moving
  // the margin, keep the first line at its absolute position where possible.
  const left = toLength(props.indentStart), right = toLength(props.indentEnd), first = toLength(props.indentFirst);
  const marL = limited(left), marR = limited(right), indent = first === undefined ? undefined : limited(first + ((left ?? 0) - (marL ?? 0)), -MARGIN);
  if (left !== marL || right !== marR || first !== indent) context.warn?.({ message: 'Paragraph margins and indents outside DrawingML limits are adjusted' });
  // CT_TextTabStopList. PowerPoint refuses to open a presentation with even one paragraph over the limit.
  const tabs = props.tabs?.filter((tab) => tab.align !== 'clear');
  if (tabs && tabs.length > 32) {
    context.warn?.({ message: 'DrawingML keeps the first 32 tab stops of a paragraph' });
    tabs.length = 32;
  }
  const written = xml(kindOf(name), {
    marL, marR, lvl: props.level || undefined, indent,
    algn: ALIGN.write(props.align === 'start' ? (props.rtl ? 'right' : 'left') : props.align === 'end' ? (props.rtl ? 'left' : 'right') : props.align as 'left' | undefined),
    defTabSz: toLength(props.defaultTabSize), rtl: props.rtl, eaLnBrk: props.eastAsianLineBreak, fontAlgn: VERTICAL_ALIGN.write(props.verticalAlign),
    latinLnBrk: props.wordWrap === undefined ? undefined : !props.wordWrap, hangingPunct: props.hangingPunctuation,
  },
    props.lineSpacing && writeLineSpacing(props.lineSpacing),
    writeSpacing('a:spcBef', props.spaceBefore),
    writeSpacing('a:spcAft', props.spaceAfter),
    props.bullet && writeBullet(props.bullet, context),
    tabs && xml('a:tabLst', null, tabs.map((tab) =>
      xml('a:tab', { pos: toLength(tab.at), algn: tab.align === 'bar' ? undefined : TAB.write(tab.align as 'start' | undefined) }))),
    defaults);
  return { ...withExtra(written, props.extra, context), name };
}

const MARGIN = 51_206_400; // ST_TextMargin and ST_TextIndent, in EMU
const limited = (value: number | undefined, low = 0): number | undefined => value === undefined ? undefined : Math.max(low, Math.min(MARGIN, value));

function writeLineSpacing(spacing: LineSpacing): XmlElement {
  if ('multiple' in spacing) return xml('a:lnSpc', null, xml('a:spcPct', { val: toFraction(spacing.multiple) }));
  return xml('a:lnSpc', null, xml('a:spcPts', { val: toHundredths('exactly' in spacing ? spacing.exactly : spacing.atLeast) }));
}

function writeSpacing(name: string, spacing: Spacing | undefined): XmlElement | undefined {
  if (spacing === undefined || spacing === 'auto') return undefined;
  return xml(name, null, typeof spacing === 'number' ? xml('a:spcPts', { val: toHundredths(spacing) }) : xml('a:spcPct', { val: toFraction(spacing.lines) }));
}

// ---- bullets ----

const BULLETS: Readonly<Record<string, (element: XmlElement, context: ReadContext) => Bullet>> = {
  buClrTx: () => ({ color: 'text' }),
  buClr: (element) => defined<Bullet>({ color: readColor(element) }),
  buSzTx: () => ({ size: { relative: 1 } }),
  buSzPct: (element) => ({ size: { relative: fraction(attribute(element, 'val')) ?? 1 } }),
  buSzPts: (element) => ({ size: { points: hundredths(attribute(element, 'val')) ?? 0 } }),
  buFontTx: () => ({ font: '' }),
  buFont: (element, context) => defined<Bullet>({ font: attribute(element, 'typeface') ?? '', fontLook: readFace(element, context) }),
  buNone: () => ({ type: 'none' }),
  buAutoNum: (element) => defined<Bullet>({ type: 'number', scheme: attribute(element, 'type'), start: number(attribute(element, 'startAt')) }),
  buChar: (element) => ({ type: 'character', text: attribute(element, 'char') ?? '' }),
  buBlip: (element, context) => defined<Bullet>({ type: 'picture', picture: readTarget(attribute(child(element, 'a:blip'), 'r:embed'), context).media }),
};

const readBullet = (element: XmlElement, context: ReadContext): Bullet =>
  [...elements(element)].reduce<Bullet>((bullet, part) => ({ ...bullet, ...entryOf(BULLETS, localName(part))?.(part, context) }), NONE);

function* writeBulletParts({ type, text, scheme, start, picture, font, fontLook, color, size }: Bullet, context: WriteContext): Generator<XmlElement> {
  if (color) yield color === 'text' ? xml('a:buClrTx') : xml('a:buClr', null, writeColor(color));
  if (size) yield 'points' in size ? xml('a:buSzPts', { val: toHundredths(size.points) }) : size.relative === 1 ? xml('a:buSzTx') : xml('a:buSzPct', { val: toFraction(Math.min(4, Math.max(0.25, size.relative))) });
  if (font !== undefined) yield font ? writeFace('a:buFont', font, fontLook) : xml('a:buFontTx');
  if (type === 'none') yield xml('a:buNone');
  if (type === 'number') {
    // OpenDocument allows bare letters and Roman numerals. All DrawingML
    // schemes for these numbers require punctuation.
    const plain = scheme && /^(alpha|roman)(Lc|Uc)Plain$/.test(scheme);
    if (plain) context.warn?.({ message: 'Letters and Roman numerals without punctuation are numbered with a period in DrawingML' });
    yield xml('a:buAutoNum', { type: plain ? scheme.replace(/Plain$/, 'Period') : scheme ?? 'arabicPeriod', startAt: start });
  }
  if (type === 'character') yield xml('a:buChar', { char: text ?? '•' });
  if (type === 'picture') yield xml('a:buBlip', null, xml('a:blip', { 'r:embed': relateMedia(picture, context) }));
}
const writeBullet = (bullet: Bullet, context: WriteContext): XmlElement[] => [...writeBulletParts(bullet, context)];

// ---- characters ----

const UNDERLINE = words({
  none: 'none', sng: 'single', words: 'words', dbl: 'double', heavy: 'thick', dotted: 'dotted', dottedHeavy: 'dottedHeavy', dash: 'dash', dashHeavy: 'dashedHeavy',
  dashLong: 'dashLong', dashLongHeavy: 'dashLongHeavy', dotDash: 'dotDash', dotDashHeavy: 'dashDotHeavy', dotDotDash: 'dotDotDash', dotDotDashHeavy: 'dashDotDotHeavy',
  wavy: 'wave', wavyHeavy: 'wavyHeavy', wavyDbl: 'wavyDouble',
});
const STRIKE = words({ noStrike: 'none', sngStrike: 'single', dblStrike: 'double' });
const CAPS = words({ none: 'none', small: 'small', all: 'all' });
const FONTS = [['a:latin', 'latin'], ['a:ea', 'eastAsian'], ['a:cs', 'complex'], ['a:sym', 'symbol']] as const;

export function readCharacterProps(element: XmlElement | undefined, context: ReadContext): CharacterProps {
  if (!element) return NONE;
  const get = (name: string): string | undefined => attribute(element, name);
  const fill = readFill(element, context), line = child(element, 'a:ln'), link = child(element, 'a:hlinkClick'), over = child(element, 'a:hlinkMouseOver');
  const under = readFill(child(element, 'a:uFill'), context), underLine = child(element, 'a:uLn');
  return defined<CharacterProps>({
    font: element.children.length ? readFonts(element, context) : undefined,
    size: hundredths(get('sz')),
    bold: bool(get('b')),
    italic: bool(get('i')),
    underline: UNDERLINE.read(get('u')),
    underlineColor: under?.type === 'solid' ? under.color : undefined,
    underlineLine: underLine && unlessEmpty(readLine(underLine, context)),
    strike: STRIKE.read(get('strike')),
    color: fill?.type === 'solid' ? fill.color : undefined,
    fill: fill?.type === 'solid' ? undefined : fill,
    outline: line && readLine(line, context),
    effects: readEffects(element, context),
    highlight: readColor(child(element, 'a:highlight')),
    caps: CAPS.read(get('cap')),
    baseline: fraction(get('baseline')),
    spacing: hundredths(get('spc')),
    kerning: hundredths(get('kern')),
    language: get('lang') || undefined,
    languageEastAsian: get('altLang') || undefined,
    noProof: bool(get('noProof')),
    link: link && readLink(link, context),
    hoverLink: over && readLink(over, context),
    extra: leftover({ ...element, name: 'a:rPr' }, context),
  });
}

function readFonts(element: XmlElement, context: ReadContext): FontNames | undefined {
  const faces = FONTS.map(([name, role]) => [role, child(element, name)] as const).filter(([, face]) => face);
  const looks = defined<FontLooks>(Object.fromEntries(faces.map(([role, face]) => [role, readFace(face, context)])));
  return unlessEmpty(defined<FontNames>({ ...Object.fromEntries(faces.map(([role, face]) => [role, attribute(face, 'typeface')])), looks: unlessEmpty(looks) }));
}

export function writeCharacterProps(props: CharacterProps, name: string, context: WriteContext): XmlElement {
  const baseline = props.baseline ?? { super: 0.3, sub: -0.25, normal: 0, none: undefined }[props.script ?? 'none'];
  const outline = props.outline === true ? { width: 0.75, fill: { type: 'solid', color: props.color ?? { theme: 'tx1' } } } as const : props.outline;
  const written = xml('a:rPr', {
    lang: props.language, altLang: props.languageEastAsian, sz: toHundredths(props.size), b: props.bold, i: props.italic,
    u: UNDERLINE.write(props.underline), strike: STRIKE.write(props.strike), kern: toHundredths(props.kerning), cap: CAPS.write(props.caps),
    spc: toHundredths(props.spacing), baseline: toFraction(baseline), noProof: props.noProof,
  },
    outline && writeLine(outline, 'a:ln', context),
    props.fill ? writeFill(props.fill, context) : props.color && !('auto' in props.color) && xml('a:solidFill', null, writeColor(props.color)),
    props.effects && writeEffects(props.effects, context),
    props.highlight && xml('a:highlight', null, writeColor(props.highlight)),
    props.underlineLine && writeLine(props.underlineLine, 'a:uLn', context),
    props.underlineColor && xml('a:uFill', null, xml('a:solidFill', null, writeColor(props.underlineColor))),
    FONTS.map(([element, role]) => props.font?.[role] !== undefined && writeFace(element, props.font[role]!, props.font.looks?.[role])),
    props.link && writeLink(props.link, 'a:hlinkClick', context),
    props.hoverLink && writeLink(props.hoverLink, 'a:hlinkMouseOver', context));
  return { ...withExtra(written, props.extra, context), name };
}
