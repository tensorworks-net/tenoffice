// How a sheet is printed.
import type { PageSetup } from '../../model.ts';
import { RECORD } from '../../../core/ole/biff/records.ts';
import type { Context, Handlers } from './context.ts';
import type { SheetDraft } from './view.ts';

const ERRORS = ['displayed', 'blank', 'dash', 'NA'] as const;
const OVER_THEN_DOWN = 1, PORTRAIT = 2, NOTHING_SET = 4, NO_COLOR = 8, DRAFT = 0x10, NOTES = 0x20, NO_ORIENTATION = 0x40;
const FIRST_PAGE = 0x80, AT_END = 0x200;

type Margins = { -readonly [K in keyof NonNullable<PageSetup['margins']>]: number };
type HeaderFooter = { -readonly [K in keyof NonNullable<PageSetup['headerFooter']>]: NonNullable<PageSetup['headerFooter']>[K] };

export function pageHandlers(sheet: SheetDraft, context: Context): Handlers & { readonly end: () => void } {
  const { page } = sheet, { biff } = context, margins: Partial<Margins> = {}, words: HeaderFooter = {};
  const text = (put: (text: string) => void): Handlers[number] =>
    (reader) => { if (reader.left) put(biff === 8 ? context.text.long(reader) : context.text.short(reader)); };
  const breaks = (put: (at: number[]) => void): Handlers[number] => (reader) => {
    const at: number[] = [];
    for (let count = reader.u16(); count > 0 && reader.left >= 2; count--) {
      at.push(reader.u16());
      if (biff === 8) reader.skip(Math.min(4, reader.left));
    }
    if (at.length) put(at);
  };
  let fits = false, fitWidth = 1, fitHeight = 1, isAligned = false; // headers with the margins: before 2007 they never were
  return {
    [RECORD.PrintSize]: (reader) => {
      // Excel 2021 reads and writes 1 for actual size and 3 for full page, the reverse of MS-XLS 2.4.204.
      const size = reader.u16();
      if (sheet.type === 'chartsheet' && size >= 1 && size <= 3) page.chartSize = size === 1 ? 'actual' : size === 2 ? 'proportional' : 'full';
    },
    [RECORD.Header]: text((text) => { if (text) words.oddHeader = text; }),
    [RECORD.Footer]: text((text) => { if (text) words.oddFooter = text; }),
    [RECORD.HeaderFooter]: (reader) => {
      const isOwn = reader.skip(12).bytes(16).every((byte) => byte === 0), flags = reader.u16();
      const lengths = [reader.u16(), reader.u16(), reader.u16(), reader.u16()];
      if (!isOwn) return;                  // a custom view's
      isAligned = (flags & 8) !== 0;
      (['evenHeader', 'evenFooter', 'firstHeader', 'firstFooter'] as const).forEach((name, i) => {
        const text = lengths[i] ? context.text.long(reader) : '';
        if (text) words[name] = text;
      });
      Object.assign(words, flags & 1 && { differentOddEven: true }, flags & 2 && { differentFirst: true },
        !(flags & 4) && { scaleWithDocument: false });
    },
    [RECORD.LeftMargin]: (reader) => { margins.left = reader.f64() * 72; },
    [RECORD.RightMargin]: (reader) => { margins.right = reader.f64() * 72; },
    [RECORD.TopMargin]: (reader) => { margins.top = reader.f64() * 72; },
    [RECORD.BottomMargin]: (reader) => { margins.bottom = reader.f64() * 72; },
    [RECORD.PrintRowCol]: (reader) => { if (reader.u16()) page.headings = true; },
    [RECORD.PrintGrid]: (reader) => { if (reader.u16()) page.gridLines = true; },
    [RECORD.HCenter]: (reader) => { if (reader.u16()) page.centerHorizontally = true; },
    [RECORD.VCenter]: (reader) => { if (reader.u16()) page.centerVertically = true; },
    [RECORD.HorizontalPageBreaks]: breaks((at) => { page.rowBreaks = at; }),
    [RECORD.VerticalPageBreaks]: breaks((at) => { page.columnBreaks = at; }),
    [RECORD.WsBool]: (reader) => { fits = (reader.u16() & 0x100) !== 0; },
    [RECORD.Setup]: (reader) => {
      const paper = reader.u16(), scale = reader.u16(), first = reader.i16(), wide = reader.u16(), high = reader.u16();
      const flags = reader.u16();
      fitWidth = wide;
      fitHeight = high;
      Object.assign(page, flags & OVER_THEN_DOWN && { order: 'overThenDown' }, flags & NO_COLOR && { blackAndWhite: true },
        flags & DRAFT && { draft: true },
        flags & NOTES && { comments: flags & AT_END ? 'atEnd' : 'asDisplayed' }, flags & FIRST_PAGE && { firstPage: first });
      const errors = ERRORS[(flags >> 10) & 3];
      if (errors && errors !== 'displayed') page.errors = errors;
      if (!(flags & NOTHING_SET)) {
        if (paper) page.paper = paper;
        if (scale && scale !== 100) page.scale = scale / 100;
        if (biff > 3 && !(flags & NO_ORIENTATION)) {
          if (!(flags & PORTRAIT)) page.landscape = true;
          else if (sheet.type === 'chartsheet') page.landscape = false; // otherwise the chart defaults to landscape
        }
      }
      if (reader.left < 22) return;
      const dpi = reader.u16();
      reader.skip(2);
      margins.header = reader.f64() * 72;
      margins.footer = reader.f64() * 72;
      const copies = reader.u16();
      if (!(flags & NOTHING_SET)) Object.assign(page, dpi && { dpi }, copies > 1 && { copies });
    },
    end: () => {
      if (Object.keys(words).length) page.headerFooter = { ...words, ...(!isAligned && { alignWithMargins: false }) };
      page.margins = { left: 54, right: 54, top: 72, bottom: 72, header: 36, footer: 36, ...margins }; // which Excel only writes if they are others
      if (fits) Object.assign(page, { fitWidth, fitHeight });
    },
  };
}
