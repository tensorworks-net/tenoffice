// What PowerPoint 2007 and later put into a .ppt beside its own records, so that they get back what these have no place
// for (MS-PPT 2.11): the theme, the layouts, text styles, table styles and timing, each in a small package of its own.
import type { DrawingTableStyle, ListStyle } from '../../core/drawing/model.ts';
import { ShapeIds } from '../../core/drawing/ooxml/ids.ts';
import { readTableStyles } from '../../core/drawing/ooxml/table.ts';
import { readListStyle } from '../../core/drawing/ooxml/text.ts';
import { readColorMap, readSchemes, readTheme } from '../../core/drawing/ooxml/theme.ts';
import type { ColorMap, Theme } from '../../core/drawing/theme.ts';
import { openPart, type ArtPictures, type OpenedPart } from '../../core/ole/art/index.ts';
import { findRecord, type OleRecord } from '../../core/ole/records.ts';
import { child, parseXml, type XmlElement } from '../../core/package/xml.ts';
import type { Layout, Timing } from '../model.ts';
import { readLayoutElement } from '../pptx/read.ts';
import { readTiming } from '../pptx/timing.ts';
import { T } from './names.ts';

type Records = readonly OleRecord[];

function open(list: Records, type: number, pictures: ArtPictures, name: RegExp): OpenedPart | undefined {
  const record = findRecord(list, type);
  return record && openPart(record.data, pictures, (file) => file.names.find((part) => name.test(part)));
}

export function readRoundTripTheme(list: Records, pictures: ArtPictures): Theme | undefined {
  const opened = open(list, T.RoundTripTheme, pictures, /\/theme\d*\.xml$/i);
  return opened?.root.name === 'a:theme' ? readTheme(opened.root, opened.context) : undefined;
}

export function readRoundTripOverride(list: Records, pictures: ArtPictures): Partial<Theme> | undefined {
  const opened = open(list, T.RoundTripTheme, pictures, /\/themeOverride\d*\.xml$/i);
  return opened && readSchemes(opened.root, opened.context);
}

// The master's own, or what a slide has instead; undefined if it has the master's.
export function readRoundTripMap(list: Records): ColorMap | undefined {
  const record = findRecord(list, T.RoundTripColorMapping);
  if (!record) return undefined;
  try {
    const root = parseXml(record.data), element = root.name === 'a:clrMap' ? root : child(root, 'a:overrideClrMapping');
    return element && readColorMap(element);
  } catch {
    return undefined;
  }
}

export interface TextStyles { readonly titleStyle?: ListStyle; readonly bodyStyle?: ListStyle; readonly otherStyle?: ListStyle }

export function readRoundTripStyles(list: Records, pictures: ArtPictures, type: number = T.RoundTripTextStyles): TextStyles | undefined {
  const opened = open(list, type, pictures, /\/slideMaster\d*\.xml$/i);
  if (!opened) return undefined;
  const { root, context } = opened;
  const [titleStyle, bodyStyle, otherStyle] = ['p:titleStyle', 'p:bodyStyle', 'p:otherStyle'].map((name) => readListStyle(child(root, name), context));
  return { ...(titleStyle && { titleStyle }), ...(bodyStyle && { bodyStyle }), ...(otherStyle && { otherStyle }) };
}

export interface RoundTripLayout { readonly instance: number; readonly layout: Omit<Layout, 'master'> }

function overrideOf(context: OpenedPart['context']): Partial<Theme> | undefined {
  const part = context.package.related(context.source, 'themeOverride'), data = part === undefined ? undefined : context.package.data(part);
  return data && readSchemes(parseXml(data), { ...context, source: part! });
}

// Slides refer to them by the instance of their record.
export function readRoundTripLayouts(list: Records, pictures: ArtPictures): RoundTripLayout[] {
  return list.filter(({ type }) => type === T.RoundTripLayout).flatMap((record): RoundTripLayout[] => {
    const opened = openPart(record.data, pictures, (file) => file.names.find((name) => /\/slideLayout\d*\.xml$/i.test(name)));
    if (opened?.root.name !== 'p:sldLayout') return [];
    const { root, context } = opened, theme = overrideOf(context);
    return [{ instance: record.instance, layout: { ...readLayoutElement(root, { ...context, ids: new ShapeIds(root) }), ...(theme && { theme }) } }];
  });
}

// The shapes that a part without any speaks of are those of the records: `idOf` gives the id of one by its number.
class OutsideIds extends ShapeIds {
  readonly #idOf: (number: string) => string;

  constructor(root: XmlElement, idOf: (number: string) => string) {
    super(root);
    this.#idOf = idOf;
  }

  override refer(id: string): string { return this.#idOf(id); }
}

export function readRoundTripTiming(list: Records, pictures: ArtPictures, idOf = (number: string): string => number): Timing | undefined {
  const opened = open(list, T.RoundTripAnimation, pictures, /\/timingInfo\d*\.xml$/i);
  return opened?.root.name === 'p:timing' ? readTiming(opened.root, { ...opened.context, ids: new OutsideIds(opened.root, idOf) }) : undefined;
}

export function readRoundTripTableStyles(list: Records, pictures: ArtPictures): { readonly styles: Readonly<Record<string, DrawingTableStyle>>; readonly default?: string } {
  const opened = open(list, T.RoundTripTableStyles, pictures, /\/tableStyles\d*\.xml$/i);
  return opened ? readTableStyles(opened.root, opened.context) : { styles: {} };
}

export const WHICH = { date: 1, footer: 2, header: 4, slideNumber: 8 } as const;

export function readFooterDefaults(list: Records): { headerFooter?: Partial<Record<keyof typeof WHICH, boolean>> } {
  const flags = findRecord(list, T.RoundTripFooterDefaults)?.data[0];
  if (flags === undefined) return {};
  const off = (['date', 'footer', 'header', 'slideNumber'] as const).filter((name) => !(flags & WHICH[name]));
  return off.length ? { headerFooter: Object.fromEntries(off.map((name) => [name, false])) } : {};
}
