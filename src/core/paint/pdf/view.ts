// What a reader shows when it opens the file (ISO 32000-1, 7.7.2 and 12.2). Many heed little of it.
import { name, type PdfDictionary, type PdfValue, raw, type Ref } from './file.ts';

export interface PdfView {
  readonly page?: number;                  // of the file, from 1
  readonly zoom?: number | 'page' | 'width' | 'content'; // 1 is as large as on paper; or what fits into the window, 'content' without the margins
  readonly layout?: keyof typeof LAYOUTS;  // one page after the other or all below each other, one or two beside each other
  readonly cover?: boolean;                // of two beside each other: the first is alone, on the right
  readonly panel?: keyof typeof PANELS;    // beside the pages. Default: the bookmarks, if there are any
  readonly openLevels?: number;            // of the bookmarks. Default 1
  readonly fullScreen?: boolean;
  readonly hide?: readonly (keyof typeof HIDDEN)[];
  readonly window?: 'fit' | 'center';      // as large as the first page; in the middle of the screen
}

const LAYOUTS = { page: 'SinglePage', column: 'OneColumn', pair: 'TwoPage', pairs: 'TwoColumn' };
const PANELS = { none: 'UseNone', bookmarks: 'UseOutlines', thumbnails: 'UseThumbs', attachments: 'UseAttachments' };
const HIDDEN = { toolbar: 'HideToolbar', menu: 'HideMenubar', controls: 'HideWindowUI' };
const FITS = { page: 'Fit', width: 'FitH', content: 'FitBH' };

// The entries of the catalog.
export function viewEntries({ page, zoom, layout, cover, panel, fullScreen, hide = [], window }: PdfView, pages: readonly Ref[], hasOutline: boolean, hasTitle: boolean): PdfDictionary {
  const shown = pages[Math.min(pages.length, Math.max(1, page ?? 1)) - 1], beside = name(PANELS[panel ?? (hasOutline ? 'bookmarks' : 'none')]);
  const place: PdfValue[] = typeof zoom === 'string' ? [name(FITS[zoom]), ...(zoom === 'page' ? [] : [raw('null')])] : [name('XYZ'), raw('null'), raw('null'), zoom ?? raw('null')];
  const preferences = {
    ...(hasTitle && { DisplayDocTitle: true }), ...Object.fromEntries(hide.map((what) => [HIDDEN[what], true])),
    ...(window && { [window === 'fit' ? 'FitWindow' : 'CenterWindow']: true }), ...(fullScreen && { NonFullScreenPageMode: beside }),
  };
  return {
    OpenAction: shown && (page !== undefined || zoom !== undefined) ? [shown, ...place] : undefined,
    PageLayout: layout && name(`${LAYOUTS[layout]}${layout.startsWith('pair') ? (cover ? 'Right' : 'Left') : ''}`),
    PageMode: fullScreen ? name('FullScreen') : panel || hasOutline ? beside : undefined,
    ViewerPreferences: Object.keys(preferences).length ? preferences : undefined,
  };
}
