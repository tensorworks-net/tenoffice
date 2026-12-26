// What drawings look like: fills, lines, effects, the shape itself, and what they say of themselves. A change names only
// what is new, and only that is set, so that the color someone gives a line and the width another gives it both hold.
import type { Drawing, Effects, Fill, Geometry, Line, Shape, ShapeLook, ShapeStyle, TextBody } from '../model.ts';
import type { Edit, Path } from '../../document/op.ts';
import type { CharacterProps, ParagraphProps } from '../../text/properties.ts';
import { isParagraph, textLength, type RichText } from '../../text/text.ts';
import type { Delta, Patch } from '../../text/delta.ts';
import { Draft } from './draft.ts';
import { isLocked, selectedIn, type DrawingOptions, type DrawingSelection } from './places.ts';

// null takes away what the drawing says itself, so that its style or placeholder decides again.
export interface LookChange {
  readonly fill?: Fill | null;
  readonly line?: Patch<Line> | null;
  readonly effects?: Patch<Effects> | null;
  readonly style?: Patch<ShapeStyle> | null;
  readonly scene3d?: string | null;
  readonly blackWhite?: string | null;
}

export interface LookOptions extends DrawingOptions {
  // What a drawing looks like with its style and placeholder applied. Effects need it: those a drawing has itself
  // replace all of its style's, so before one is changed the others have to be written out.
  readonly lookOf?: (drawing: Drawing, path: Path) => ShapeLook | undefined;
}

type Looking = Extract<Drawing, ShapeLook & { readonly type: 'shape' | 'picture' }>;
const hasLook = (drawing: Drawing): drawing is Looking => drawing.type === 'shape' || drawing.type === 'picture';

// The selected shapes and pictures, those in selected groups too.
export function* lookingIn(drawings: readonly { readonly path: Path; readonly drawing: Drawing }[]): Generator<{ readonly path: Path; readonly drawing: Looking }> {
  for (const { path, drawing } of drawings) {
    if (hasLook(drawing)) yield { path, drawing };
    else if (drawing.type === 'group') yield* lookingIn(drawing.children.map((child, i) => ({ path: [...path, 'children', i], drawing: child })));
  }
}

export function setLook<D>(document: D, selection: DrawingSelection, change: LookChange, options: LookOptions = {}): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing } of lookingIn(selectedIn(document, selection))) {
    for (const [key, value] of Object.entries(change)) {
      const at = [...path, key];
      if (value === null || value === undefined || typeof value === 'string' || key === 'fill') draft.set(at, value ?? undefined);
      else {
        const inherited = key === 'effects' && !drawing.effects ? options.lookOf?.(drawing, path)?.effects : undefined;
        if (inherited) draft.set(at, withoutNothing({ ...inherited, ...value }));
        else draft.patch(at, nothingForNull(value));
      }
    }
  }
  return { ops: draft.ops, selection };
}

const nothingForNull = (change: object): object => Object.fromEntries(Object.entries(change).map(([key, value]) => [key, value ?? undefined]));
const withoutNothing = (values: object): object => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null && value !== undefined));

// Another shape, with everything else as it is. For a picture, what it is cut to.
export function setGeometry<D>(document: D, selection: DrawingSelection, geometry: Geometry): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing } of lookingIn(selectedIn(document, selection))) {
    if (isLocked(drawing, 'shapeType') || (drawing.type === 'shape' && drawing.connector)) continue;
    // A picture is a rectangle if nothing is said, or, in a placeholder, like that.
    const isPlain = drawing.type === 'picture' && !drawing.placeholder && 'preset' in geometry && geometry.preset === 'rect';
    draft.set([...path, 'geometry'], isPlain ? undefined : geometry);
  }
  return { ops: draft.ops, selection };
}

// Nothing is written on lines from one shape to another.
export const takesText = (drawing: Drawing): drawing is Shape => drawing.type === 'shape' && !drawing.connector;

// Insets, anchor, columns, direction, how the text is fitted: the box that text is in.
export function setBody<D>(document: D, selection: DrawingSelection, change: Patch<TextBody>): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing } of lookingIn(selectedIn(document, selection))) if (takesText(drawing)) draft.patch([...path, 'body'], nothingForNull(change));
  return { ops: draft.ops, selection };
}

// ---- what drawings say of themselves ----

export type DrawingProperties = Pick<Drawing, 'name' | 'title' | 'description' | 'decorative' | 'hidden' | 'locks' | 'link' | 'hoverLink'>;

// Its name, alternative text, links and locks. What is decorative needs no alternative text, and has none.
export function setProperties<D>(document: D, selection: DrawingSelection, change: Patch<DrawingProperties>): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  const implied = change.decorative ? { title: undefined, description: undefined } : change.description ? { decorative: undefined } : {};
  for (const { path } of selectedIn(document, selection)) draft.patch(path, { ...implied, ...nothingForNull(change) });
  return { ops: draft.ops, selection };
}

// ---- copying the format ----

export interface Format {
  readonly look: Pick<ShapeLook, 'fill' | 'line' | 'effects' | 'style' | 'scene3d'>;
  readonly body?: Pick<TextBody, 'anchor' | 'anchorCenter' | 'insetLeft' | 'insetTop' | 'insetRight' | 'insetBottom'>;
  readonly character?: CharacterProps;
  readonly paragraph?: ParagraphProps;
}

const LOOK = ['fill', 'line', 'effects', 'style', 'scene3d'] as const;
const BODY = ['anchor', 'anchorCenter', 'insetLeft', 'insetTop', 'insetRight', 'insetBottom'] as const;
// These are about what is written, not about how it looks.
const OF_CONTENT: ReadonlySet<string> = new Set(['link', 'hoverLink', 'language', 'languageEastAsian', 'languageComplex', 'noProof', 'level', 'extra']);

const pick = <T extends object, K extends keyof T>(from: T, keys: readonly K[]): Pick<T, K> =>
  Object.fromEntries(keys.flatMap((key) => (from[key] === undefined ? [] : [[key, from[key]]]))) as Pick<T, K>;
const looksOnly = <T extends object>(props: T): T => Object.fromEntries(Object.entries(props).filter(([key]) => !OF_CONTENT.has(key))) as T;

// The format of a drawing, for `applyFormat`. In text it is that of its beginning.
export function formatOf(drawing: Drawing): Format | undefined {
  if (!hasLook(drawing)) return undefined;
  const first = drawing.type === 'shape' ? drawing.text?.blocks.find(isParagraph) : undefined;
  return {
    look: pick(drawing, LOOK),
    ...(drawing.type === 'shape' && drawing.body && { body: pick(drawing.body, BODY) }),
    ...(first && { character: looksOnly(first.content[0]?.props ?? first.mark ?? {}), paragraph: looksOnly(first.props) }),
  };
}

export function applyFormat<D>(document: D, selection: DrawingSelection, { look, body = {}, character, paragraph }: Format): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  const whole = (values: object, keys: readonly string[]): object => ({ ...Object.fromEntries(keys.map((key) => [key, undefined])), ...values });
  for (const { path, drawing } of lookingIn(selectedIn(document, selection))) {
    draft.patch(path, whole(look, LOOK));
    if (!takesText(drawing)) continue;
    draft.patch([...path, 'body'], whole(body, BODY));
    if (drawing.text && (character || paragraph)) {
      const delta = reformatted(drawing.text, character ?? {}, paragraph ?? {});
      if (delta.length) draft.add({ path: [...path, 'text'], delta });
    }
  }
  return { ops: draft.ops, selection };
}

// All of a text in one format: what it has beyond that is taken away.
function reformatted(text: RichText, character: CharacterProps, paragraph: ParagraphProps): Delta {
  const length = textLength(text);
  if (!length) return [];
  const paragraphs = text.blocks.filter(isParagraph);
  const patch = <P extends object>(wanted: P, present: readonly object[]): Patch<P> =>
    ({ ...Object.fromEntries(present.flatMap((props) => Object.keys(looksOnly(props))).map((key) => [key, null])), ...wanted }) as Patch<P>;
  return [{
    retain: length,
    props: patch(character, paragraphs.flatMap(({ content, mark }) => [...content.map(({ props }) => props), mark ?? {}])),
    paragraph: patch(paragraph, paragraphs.map(({ props }) => props)),
  }];
}
