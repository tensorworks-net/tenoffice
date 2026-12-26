// What a presentation says and shows, whatever format it comes from: everything looked up that a placeholder, a style, a
// theme or a master gives, colors as RGB, media by what is in them, and shapes by their place instead of their ids. Two
// presentations that are the same for the person who sees them have the same facts. For slides-kept.corpus.ts.
import type { Chart } from '../src/core/chart/model.ts';
import { resolveColor, toHex, type Color } from '../src/core/color.ts';
import { flatten } from '../src/core/drawing/geometry/path.ts';
import type { Presets } from '../src/core/drawing/geometry/presets.ts';
import { resolveGeometry } from '../src/core/drawing/geometry/shape.ts';
import { frameInParent, frameMatrix, transformPath } from '../src/core/drawing/geometry/transform.ts';
import type { Drawing, Effects, Fill, Frame, Geometry, ImageFill, Line, ListStyle, ShapeLook, TableFrame, TextBody, TextField, TextMath } from '../src/core/drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../src/core/drawing/paint/paragraphs.ts';
import { shapesIn } from '../src/core/drawing/paint/drawing.ts';
import { lineStroke } from '../src/core/drawing/paint/line.ts';
import { cellLook, cellText, layoutTable } from '../src/core/drawing/paint/table.ts';
import { entryOf } from '../src/core/entries.ts';
import { toLinear } from '../src/core/math/linear/write.ts';
import { readLook } from '../src/core/math/look.ts';
import { nodesIn } from '../src/core/math/model.ts';
import { equationIn } from '../src/core/math/omml.ts';
import { plainLook } from '../src/core/odf/resolve.ts';
import type { CharacterProps, Hyperlink, ParagraphProps } from '../src/core/text/properties.ts';
import { isParagraph, type Embed, type RichText } from '../src/core/text/text.ts';
import { partBox, shapeNames } from '../src/slides/animate/diagram.ts';
import { animationsOf } from '../src/slides/edit/index.ts';
import { effectOf } from '../src/slides/edit/effects/index.ts';
import { backgroundFill, environmentFor, type SlideEnvironment } from '../src/slides/layout/environment.ts';
import type { Presentation, SlideBase, TimeNode } from '../src/slides/model.ts';
import { backgroundOf, behind, bodyOf, frameOf, resolveDrawing, sheetAt, stylesOf, type Sheet } from '../src/slides/resolve/index.ts';

type Facts = Readonly<Record<string, unknown>>;

// `designs`: masters and layouts as such, too, which OpenDocument has only one kind of. What they put behind a slide counts anyway.
export function factsOf(document: Presentation, environment: SlideEnvironment, designs = true): Facts {
  const { width, height, slides, sections = [], customShows = [], masterOrder, masters, layouts, show = {}, firstSlideNumber = 1 } = document;
  const place = (id: string): number => slides.findIndex((slide) => slide.id === id);
  const named = (list: readonly { readonly name: string; readonly slides: readonly string[] }[]) => list.map((one) => ({ name: one.name, slides: one.slides.map(place) }));
  return {
    size: { width, height }, sections: named(sections), shows: named(customShows), firstSlideNumber,
    show: { loop: show.loop ?? false, type: show.type ?? 'presenter' },
    slides: slides.map((slide, i) => {
      const { layout, hidden = false, showMasterShapes = true, notes } = slide;
      return {
        ...factsOfSheet(document, ['slides', i], slide, environment), hidden, ...(designs && { showMasterShapes, layout: entryOf(layouts, layout)?.name ?? '' }),
        comments: (slide.comments ?? []).map((comment, _, all) => ({
          text: words(comment.text), author: entryOf(document.commentAuthors ?? {}, comment.author)?.name, date: comment.date?.slice(0, 19), resolved: comment.resolved ?? false,
          answers: all.findIndex(({ id }) => id === comment.parent), shape: placeIn(slide.shapes, comment.shape),
        })),
        notes: notes && notes.shapes.some((shape) => shape.type !== 'shape' || (shape.text && words(shape.text).replace(/[|\[\]]|slidenum/g, ''))) && byPlaceholder(factsOfSheet(document, ['slides', i, 'notes'], notes, environment).shapes as readonly Facts[]),
      };
    }),
    masters: designs && masterOrder.map((id) => {
      const master = masters[id]!;
      return { ...factsOfSheet(document, ['masters', id], master, environment), layouts: master.layouts.map((own) => factsOfSheet(document, ['layouts', own], layouts[own]!, environment)) };
    }),
  };
}

function factsOfSheet(document: Presentation, path: readonly (string | number)[], { name = '', shapes, transition }: SlideBase, environment: SlideEnvironment): Facts {
  const sheet = sheetAt(document, path)!, look = new Looks(sheet, environment), background = path[2] === 'notes' ? undefined : backgroundOf(sheet);
  const { type = 'none', options, duration, onClick = true, after, sound } = transition ?? {};
  return {
    ...(path[0] === 'slides' && path[2] !== 'notes' && { behind: behind(sheet).flatMap(({ shapes: fixed }) => fixed.map((shape) => look.drawing(shape, fixed))) }),
    name: path[0] === 'slides' ? name : name.trim(), background: look.fill(background && backgroundFill(background, sheet.theme)), shapes: shapes.map((shape) => look.drawing(shape, shapes)),
    transition: { type, options, duration, onClick, after, sound: typeof sound === 'object' ? look.media(sound.media) : sound },
    animations: path[2] === 'notes' ? [] : animationsOf(document, path).map(({ node, trigger, delay, duration: time, shape, paragraphs, part, clicked }) => {
      const effect = effectOf(node);
      return {
        effect: node.preset && `${node.preset.class} ${node.preset.id} ${node.preset.subtype ?? 0}`, name: effect && `${effect.key} ${effect.direction ?? ''}`, trigger, delay, time, shape: placeIn(shapes, shape),
        paragraphs, part: part && look.part(shapes.find(({ id }) => id === shape), part), clicked: placeIn(shapes, clicked), repeat: node.repeat, letters: node.iterate, does: parts(node), after: node.children?.flatMap(({ followers = [] }) => followers.map(({ type: kind }) => kind)),
      };
    }),
  };
}
// Which comes first on a page of notes is nobody's concern.
const byPlaceholder = (shapes: readonly Facts[]): Facts => Object.fromEntries(shapes.map((shape, i) => [shape.placeholder ?? i, shape]));
const parts = ({ children = [] }: TimeNode): readonly string[] => children.flatMap((child) => [`${child.type} ${child.attribute?.join() ?? child.effect ?? ''}`, ...parts(child)]);

// What a shape is called, or where it is among the others, in groups too: '2/0'.
function placeIn(shapes: readonly Drawing[], id: string | undefined, before = ''): string | undefined {
  if (id === undefined) return undefined;
  for (const [i, shape] of shapes.entries()) {
    const inside = shape.type === 'group' ? placeIn(shape.children, id, `${before}${i}/`) : undefined;
    if (shape.id === id || inside) return inside ?? shape.name ?? `${before}${i}`;
  }
  return before ? undefined : 'none';
}

// ---- drawings ----

const digests = new WeakMap<Uint8Array, string>();
const digest = (data: Uint8Array): string => {
  let own = digests.get(data);
  if (own === undefined) digests.set(data, (own = `${data.length} bytes, ${data.reduce((sum, byte) => (sum * 31 + byte) % 1_000_003, 7)}`));
  return own;
};
// Times and shares are counted in hundredths, so that all numbers may be compared alike.
const percent = (value: number | undefined, otherwise = 0): number => Math.round((value ?? otherwise) * 1000) / 10;

const BLACK = { type: 'solid', color: { rgb: '000000' } } as const;

class Looks {
  readonly #sheet: Sheet;
  readonly #environment: SlideEnvironment;

  constructor(sheet: Sheet, environment: SlideEnvironment) { this.#sheet = sheet; this.#environment = environment; }

  media(id: string | undefined): string | undefined {
    const media = id === undefined ? undefined : entryOf(this.#sheet.presentation.media, id);
    return id === undefined ? undefined : media ? digest(media.data) : 'missing';
  }
  color(color: Color | undefined): string | undefined {
    return color && toHex(resolveColor(color, { theme: this.#sheet.theme.colors, map: this.#sheet.colorMap }));
  }

  drawing(own: Drawing, around: readonly Drawing[]): Facts {
    const drawing = resolveDrawing(own, this.#sheet), frame = own.frame ?? frameOf(own, this.#sheet), name = nameOf(own), { title, description, hidden = false, decorative = false, link, hoverLink, locks = [], placeholder } = own;
    const common = {
      type: own.type, name, title, description, hidden, decorative, link: this.link(link), hoverLink: this.link(hoverLink), locks: locks.filter((lock) => lock !== 'group').sort().join(' '), placeholder: placeholder?.type, frame: frame && frameFacts(frame),
    };
    switch (drawing.type) {
      case 'group': return {
        // A group is where its members are, and turned as they are.
        ...common, frame: undefined, fill: this.fill(drawing.fill), effects: this.effects(drawing.effects),
        children: own.type === 'group' && frame ? own.children.map((child) => this.drawing(child.frame ? { ...child, frame: frameInParent(child.frame, { frame, inner: own.inner }) } : child, own.children)) : [],
      };
      case 'shape': {
        const { connector, textBox = false, text: given, geometry, body: _, ...rest } = drawing, text = given && words(given).replaceAll('|', '') ? given : undefined;
        return {
          // However a connector is turned, what counts is where it goes.
          ...common, ...(connector && { frame: undefined }), textBox: !placeholder && textBox, outline: outline(geometry, frame, this.#environment.presets, connector !== undefined), ...this.look(rest), body: text && this.body(bodyOf(drawing, this.#sheet)),
          connects: connector && [connector.start, connector.end].map((end) => end && `${placeIn(around, end.shape)} at ${end.site}`),
          text: text && this.text(text, stylesOf(own, this.#sheet, plainLook(drawing, this.#sheet.theme).text)),
        };
      }
      case 'picture': {
        const { image, media, geometry } = drawing;
        return {
          ...common, ...(media && link?.action === 'ppaction://media' && { link: undefined }), outline: outline(geometry, frame, this.#environment.presets), ...this.look(drawing), image: this.image(image),
          plays: media && { kind: media.kind, media: this.media(media.media), url: media.url, start: percent(media.start), end: percent(media.end), fadeIn: percent(media.fadeIn), fadeOut: percent(media.fadeOut), bookmarks: media.bookmarks?.length ?? 0 },
        };
      }
      case 'table': return { ...common, ...this.table(own as TableFrame, common.frame) };
      case 'chart': return { ...common, chart: this.chart(drawing.chart) };
      case 'diagram': return {
        ...common, says: drawing.content?.points.map(({ level, text }) => `${'  '.repeat(level)}${words(text)}`), layout: drawing.parts.layout && this.media(drawing.parts.layout) !== undefined,
      };
      case 'object': return { ...common, program: drawing.program, data: this.media(drawing.data), image: drawing.image && this.image(drawing.image) };
      case 'ink': return { ...common, data: this.media(drawing.data) };
    }
  }

  // Of a chart what it is called, of SmartArt where it is, for its shapes have other names in every file.
  part(own: Drawing | undefined, part: object): unknown {
    if (own?.type !== 'diagram' || !('diagram' in part)) return JSON.stringify(part, (_, value: unknown) => (value === -3 ? undefined : value));
    const shapes = shapesIn(own, environmentFor(this.#sheet, this.#environment)), box = partBox(shapes, shapeNames(own, shapes, this.#sheet.presentation), String(part.diagram));
    return box && { x: box.x, y: box.y, width: box.width, height: box.height };
  }

  link(link: Hyperlink | undefined): Facts | undefined {
    const at = link?.anchor === undefined ? undefined : this.#sheet.presentation.slides.findIndex(({ id }) => id === link.anchor);
    return link && { url: link.url, slide: at === -1 ? link.anchor : at, action: link.action, tooltip: link.tooltip };
  }

  look(shape: ShapeLook): Facts {
    const { fill, line, effects, scene3d } = plainLook(shape, this.#sheet.theme);
    return { fill: this.fill(fill), line: this.line(line), effects: this.effects(effects), depth: this.plain(scene3d) };
  }

  fill(fill: Fill | undefined): unknown {
    switch (fill?.type) {
      case undefined: case 'none': return 'none';
      case 'solid': return this.color(fill.color);
      case 'gradient': return {
        stops: [...fill.stops].sort((a, b) => a.at - b.at).map(({ at, color }) => ({ at: percent(at), color: this.color(color) })), path: fill.path, turned: fill.rotateWithShape,
        ...(fill.path ? { focus: fill.focus && insets(fill.focus) } : { angle: ((fill.angle ?? 0) % 360 + 360) % 360, scaled: fill.scaled ?? false }),
      };
      case 'pattern': return { preset: fill.preset, foreground: this.color(fill.foreground), background: this.color(fill.background) };
      case 'image': return this.image(fill);
      case 'group': return 'group';
    }
  }
  image({ media, url, svg, crop, stretch, tile, opacity, changes }: ImageFill): Facts {
    const nothing = { left: 0, top: 0, right: 0, bottom: 0 };
    return {
      media: this.media(media), url, svg: this.media(svg), crop: insets(crop ?? nothing), stretch: tile ? undefined : insets(stretch ?? nothing), tile: tile && { ...tile, scaleX: percent(tile.scaleX, 1), scaleY: percent(tile.scaleY, 1) },
      opacity: percent(opacity, 1), changes: changes?.map((change) => this.plain(change)),
    };
  }
  line(line: Line | undefined): unknown {
    if (!line?.fill || line.fill.type === 'none') return 'none';
    const { fill, width = 0.75, cap = 'flat', join, compound = 'single', align = 'center', head, tail } = line;
    const end = (own: Line['head']): string | undefined => (own && own.type !== 'none' ? `${own.type} ${own.width ?? 'medium'} ${own.length ?? 'medium'}` : undefined);
    // As it is drawn, for not every format knows the names.
    const dash = lineStroke({ ...line, width: 1, fill: BLACK }, environmentFor(this.#sheet, this.#environment))?.dash?.map((one) => percent(one));
    return { fill: this.fill(fill), width, dash, cap, join: join ?? 'round', compound, align, head: end(head), tail: end(tail) };
  }
  effects(effects: Effects | undefined): unknown {
    const { extra: _, ...known } = effects ?? {};
    return Object.keys(known).length ? this.plain(known) : undefined;
  }
  // Any part of the model with its colors and media looked up, and without what only a file is interested in.
  plain(value: unknown): unknown {
    if (typeof value === 'string') return value.replace(/ xmlns:\w+="[^"]*"/g, ''); // 3D is kept as it is written
    if (typeof value !== 'object' || value === null) return value;
    if (Array.isArray(value)) return value.map((one) => this.plain(one));
    if (['rgb', 'theme', 'preset', 'system'].some((key) => key in value) && Object.keys(value).every((key) => ['rgb', 'theme', 'preset', 'system', 'changes'].includes(key))) return this.color(value as Color);
    if ('type' in value && (value as Fill).type === 'image') return this.image(value as ImageFill);
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'extra').map(([key, one]) => [key, key === 'geometry' ? JSON.stringify(one) : this.plain(one)]));
  }

  // ---- text ----

  body({ insetLeft = 7.2, insetRight = 7.2, insetTop = 3.6, insetBottom = 3.6, anchor = 'top', anchorCenter = false, wrap = true, direction = 'horizontal', rotation = 0, upright = false, columns = 1, columnGap = 0, fit, warp }: TextBody): Facts {
    return {
      insets: { left: insetLeft, top: insetTop, right: insetRight, bottom: insetBottom }, anchor, anchorCenter, wrap, direction, rotation, upright, columns, columnGap: columns > 1 ? columnGap : 0, fit: fit?.type ?? 'none', warp: warp?.preset,
    };
  }

  text({ blocks }: RichText, styles: readonly (ListStyle | undefined)[]): readonly Facts[] {
    return blocks.filter(isParagraph).map(({ props, content, mark }) => {
      const level = props.level ?? 0, all = cascadeParagraph(styles, level, props), runs: { text: string; readonly look: Facts }[] = [];
      for (const { text, embed, props: own } of content) {
        const props = embed?.type === 'math' ? { ...mathLook(embed, own), ...own } : own, inherited = cascadeCharacter(styles, level), look = this.character({ ...inherited, ...props, font: { ...inherited.font, ...props.font } });
        const said = text ?? describe(embed), last = runs.at(-1);
        if (last && JSON.stringify(last.look) === JSON.stringify(look)) last.text += said;
        else if (said) runs.push({ text: said, look });
      }
      return { ...this.paragraph(all, level), runs, ...(!runs.length && { size: { ...cascadeCharacter(styles, level), ...mark }.size ?? 18 }) };
    });
  }

  character(props: CharacterProps): Facts {
    const { theme } = this.#sheet, { font = {}, size = 18, bold = false, italic = false, underline = 'none', underlineColor, strike = 'none', color, fill, outline: contour, effects, highlight, caps = 'none', baseline = 0, spacing = 0, link, rtl } = props;
    const named = (name: string | undefined): string | undefined => (name?.startsWith('+mj') ? theme.major.latin : name?.startsWith('+mn') ? theme.minor.latin : name || undefined);
    return {
      font: named(font.latin) ?? theme.minor.latin, eastAsian: font.eastAsian?.startsWith('+') ? undefined : font.eastAsian || undefined, complex: font.complex?.startsWith('+') ? undefined : font.complex || undefined, size, bold, italic, underline,
      underlineColor: this.color(underlineColor), strike, color: link && link.color !== 'text' ? 'link' : fill ? this.fill(fill) : this.color(color ?? { theme: 'tx1' }), outline: contour === true ? true : contour && this.line(contour),
      effects: this.effects(effects), highlight: this.color(highlight), caps, baseline: percent(baseline), spacing, link: this.link(link), rtl,
    };
  }

  paragraph({ align = 'left', indentStart = 0, indentFirst = 0, indentEnd = 0, spaceBefore = 0, spaceAfter = 0, lineSpacing, bullet, tabs = [], rtl = false }: ParagraphProps, level: number): Facts {
    const space = (value: typeof spaceBefore): unknown => (typeof value === 'object' ? { lines: percent(value.lines) } : value), { type = 'none', text, scheme, start = 1, picture, font, color, size } = bullet ?? {};
    return {
      level, align: align === 'start' ? 'left' : align === 'end' ? 'right' : align, start: indentStart, first: indentFirst, end: indentEnd, before: space(spaceBefore), after: space(spaceAfter),
      line: !lineSpacing ? { multiple: 100 } : 'multiple' in lineSpacing ? { multiple: percent(lineSpacing.multiple) } : lineSpacing, tabs: tabs.map(({ at, align: side = 'start' }) => ({ at, side })), rtl,
      bullet: type === 'none' ? 'none' : {
        type, ...(type === 'character' && { text }), ...(type === 'number' && { scheme: scheme ?? 'arabicPeriod', start }), ...(type === 'picture' && { picture: this.media(picture) }), font: font || undefined,
        color: !color || color === 'text' ? 'text' : this.color(color), size: !size ? { relative: 100 } : 'relative' in size ? { relative: percent(size.relative) } : size,
      },
    };
  }

  // ---- tables and charts ----

  // Rows are at least as high as their texts, whatever the file says, and the table as high as its rows.
  table(own: TableFrame, frame: Facts | undefined): Facts {
    const { table } = own, environment = environmentFor(this.#sheet, this.#environment), { rows: edges } = layoutTable(asWritten(own), environment);
    return {
      columns: table.columns.map(({ width }) => width), rows: edges.slice(1).map((edge, i) => edge - edges[i]!), frame: { ...frame, height: edges.at(-1) }, rtl: table.rtl ?? false,
      cells: table.rows.map(({ cells }, row) => cells.map(({ merged, rowSpan = 1, columnSpan = 1, body = {}, text }, column) => {
        if (merged) return 'covered';
        const { fill, borders } = cellLook(table, row, column, environment), at = { row, column };
        const color = (value: Fill | undefined, colors = environment.colors): unknown => (value?.type === 'solid' ? toHex(resolveColor(value.color, colors)) : this.fill(value));
        const sides = Object.entries(borders).filter(([, border]) => border?.value.fill && border.value.fill.type !== 'none').map(([side, border]) =>
          [side, { ...(this.line(border!.value) as Facts), fill: color(border!.value.fill, border!.environment.colors) }]);
        return {
          rowSpan, columnSpan, body: this.body(body), fill: color(fill?.value, fill?.environment.colors), borders: Object.fromEntries(sides),
          text: this.text(text, stylesOf(own, this.#sheet, cellText(table, row, column, environment), at)),
        };
      })),
    };
  }

  chart(chart: Chart): unknown {
    // Plots and their axes in the order in which the series need them, for files have them in others.
    const { workbook: _, parts: __, styleSheet: ___, series, ...rest } = chart, plots = arranged(chart.plots, series.map(({ plot }) => plot)), axes = arranged(chart.axes, plots.flatMap(({ axes = [] }) => axes));
    const plot = new Map(plots.map(({ id }, i) => [id, i])), axis = new Map(axes.map(({ id }, i) => [id, i]));
    const bare = (value: unknown): unknown => {
      if (typeof value !== 'object' || value === null) return value;
      if (Array.isArray(value)) return value.map(bare);
      return Object.fromEntries(Object.entries(value).filter(([key]) => !['id', 'formula', 'extra', 'index'].includes(key)).map(([key, one]) => [key, bare(one)]));
    };
    return this.plain(bare({
      ...rest, axes: axes.map((own) => ({ ...own, crosses: axis.get(own.crosses as unknown as string) })), plots: plots.map((own) => ({ ...own, axes: own.axes?.map((id) => axis.get(id)) })),
      series: series.map((own) => ({ ...own, plot: plot.get(own.plot) })),
    }));
  }
}

const arranged = <T extends { readonly id: unknown }>(all: readonly T[], ids: readonly unknown[]): readonly T[] => {
  const place = (own: T): number => { const at = ids.indexOf(own.id); return at < 0 ? ids.length : at; };
  return [...all].sort((a, b) => place(a) - place(b));
};

// OpenDocument has the lines as high as a font says, all others as PowerPoint does: that is no difference here.
const asWritten = (own: TableFrame): TableFrame => ({
  ...own, table: { ...own.table, rows: own.table.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, text: { blocks: cell.text.blocks.map((block) => {
    if (!isParagraph(block)) return block;
    return { ...block, props: { ...block.props, lineHeight: 'size' as const } };
  }) } })) })) },
});
// What footers are called is made up by whoever reads OpenDocument.
const FOOTERS: ReadonlySet<string | undefined> = new Set(['date', 'footer', 'slideNumber', 'header']);
const nameOf = ({ name, placeholder }: Drawing): string | undefined => (FOOTERS.has(placeholder?.type) ? placeholder!.type : name);

const insets = ({ left, top, right, bottom }: { left: number; top: number; right: number; bottom: number }): Facts => ({ left: percent(left), top: percent(top), right: percent(right), bottom: percent(bottom) });
const frameFacts = ({ x, y, width, height, rotation = 0, flipH = false, flipV = false }: Frame): Facts => ({ x, y, width, height, rotation: ((rotation % 360) + 360) % 360, flipH, flipV });
const describe = (embed: Embed | undefined): string => (embed?.type === 'field' ? `[${(embed as TextField).field}]` : embed?.type === 'math' ? `$${toLinear(equationIn(embed as TextMath))}$` : '');
const words = ({ blocks }: RichText): string => blocks.filter(isParagraph).map(({ content }) => content.map(({ text, embed }) => text ?? describe(embed)).join('')).join('|');

// What the first letters of an equation look like stands for all.
function mathLook(embed: Embed, look: CharacterProps): CharacterProps {
  for (const line of equationIn({ ...(embed as TextMath), look }).lines) for (const node of nodesIn(line)) if (node.type === 'run' && node.look) return { ...readLook(node.look), font: {} };
  return {};
}

// The line around a shape, however it is said: how far it reaches, and how long it is.
function outline(geometry: Geometry | undefined, frame: Frame | undefined, presets: Presets | undefined, isOnPage = false): Facts | undefined {
  if (!geometry || !frame) return undefined;
  const matrix = isOnPage ? frameMatrix(frame) : undefined;
  const points = resolveGeometry(geometry, frame.width, frame.height, presets).paths.flatMap(({ path }) => flatten(matrix ? transformPath(path, matrix) : path).map((line) => line.points)), all = points.flat();
  if (!all.length) return undefined;
  const long = points.reduce((sum, line) => sum + line.slice(1).reduce((length, [x, y], i) => length + Math.hypot(x - line[i]![0], y - line[i]![1]), 0), 0);
  const [xs, ys] = [all.map(([x]) => x), all.map(([, y]) => y)];
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys), length: long, ...(isOnPage && { begins: { x: xs[0], y: ys[0] }, ends: { x: xs.at(-1), y: ys.at(-1) } }) };
}

// ---- comparing them ----

export interface Difference { readonly place: string; readonly expected: unknown; readonly is: unknown }

const hex = /^#?[0-9a-f]{6}(?:[0-9a-f]{2})?$/i;
const channels = (color: string): number[] => Array.from({ length: 4 }, (_, i) => Number.parseInt(color.replace('#', '').slice(i * 2, i * 2 + 2) || 'ff', 16));
const isNothing = (value: unknown): boolean => value === undefined || value === null || value === false || value === '' || value === 'none'
  || (typeof value === 'object' && Object.values(value as object).every(isNothing));

// Each format rounds in its own way: a third of a point, or half a percent of what is large, makes no difference.
function isSame(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= Math.max(0.34, Math.abs(a) * 0.005);
  if (typeof a === 'string' && typeof b === 'string' && hex.test(a) && hex.test(b)) { const other = channels(b); return channels(a).every((one, i) => Math.abs(one - other[i]!) <= 3); }
  return a === b || (isNothing(a) && isNothing(b));
}

export function* differencesIn(expected: unknown, is: unknown, place = ''): Generator<Difference> {
  if (isSame(expected, is)) return;
  if (typeof expected !== 'object' || typeof is !== 'object' || !expected || !is) { yield { place, expected, is }; return; }
  if (Array.isArray(expected) && Array.isArray(is)) {
    const ordered = inOrder(expected, is);
    if (ordered) { yield { place: `${place} (order)`, expected: brief(expected), is: brief(is) }; is = ordered; }
  }
  if (Array.isArray(expected) && Array.isArray(is) && expected.length !== is.length) { yield { place: `${place} (how many)`, expected: brief(expected), is: brief(is) }; return; }
  for (const key of new Set([...Object.keys(expected), ...Object.keys(is as Facts)])) {
    yield* differencesIn((expected as Facts)[key], (is as Facts)[key], place ? `${place} › ${key}` : key);
  }
}
// The same shapes in another order, by their names. Undefined: there is nothing to put in order.
function inOrder(expected: readonly unknown[], is: readonly unknown[]): readonly unknown[] | undefined {
  const names = (list: readonly unknown[]): unknown[] => list.map((one) => (typeof one === 'object' && one ? (one as Facts).name : undefined)), [a, b] = [names(expected), names(is)];
  if ([a, b].some((list) => new Set(list).size < list.length || list.some((name) => typeof name !== 'string' || !name))) return undefined;
  const common = a.filter((name) => b.includes(name)), rest = is.filter((_, i) => !a.includes(b[i]));
  if (common.length < 2 || b.filter((name) => a.includes(name)).every((name, i) => name === common[i])) return undefined;
  const ordered = a.flatMap((name) => (b.includes(name) ? [is[b.indexOf(name)]] : rest.splice(0, 1)));
  return [...ordered, ...rest];
}
const brief = (list: readonly unknown[]): string => `${list.length}: ${list.map((one) => (typeof one !== 'object' || !one ? String(one) : String((one as Facts).type ?? (one as Facts).text ?? (one as Facts).effect ?? '') + (typeof (one as Facts).name === 'string' ? ` ${(one as Facts).name as string}` : ''))).join(', ').slice(0, 160)}`;

// The kind of a place: without the numbers of slides, shapes and paragraphs.
export const kindOf = (place: string): string => place.replace(/ › \d+(?= |$)/g, '').replace(/children › /g, '');
