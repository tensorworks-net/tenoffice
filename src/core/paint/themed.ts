// SVG pictures that take the colors of the theme, as Office's icons do. Their style sheet has a class for each,
//
//   .MsftOfcThm_Accent1_Fill_v2 { fill:#4472C4; }    or    .MsftOfcThm_Text1_lumMod_75_lumOff_25_Stroke { … }
//
// with the color it had when the picture was last changed. PowerPoint goes by the class. In a scene the id of such a picture has
// the colors behind it: `image2.svg#MsftOfcThm_Accent1_Fill_v2=ED7D31`.
import type { Color, ThemeColorName } from '../color.ts';
import type { Media } from '../document/document.ts';
import { entryOf } from '../entries.ts';

const PREFIX = 'MsftOfcThm_';
const CLASS = /\bMsftOfcThm_(?:(Accent[1-6]|Text[12]|Background[12])|(Hyperlink|FollowedHyperlink))((?:_[a-z][A-Za-z]*_\d+)*)_(Fill|Stroke)(?:_v\d+)?\b/g;

export interface ThemedClass {
  readonly name: string;
  readonly color: Color;
}

// Those that a picture has: none, but for the few that are made like this.
export function themedClasses(media: Media | undefined): readonly ThemedClass[] {
  if (!media || !media.type.startsWith('image/svg')) return NONE;
  let classes = known.get(media);
  if (!classes) known.set(media, classes = read(new TextDecoder().decode(media.data)));
  return classes;
}
const NONE: readonly ThemedClass[] = [];
const known = new WeakMap<Media, readonly ThemedClass[]>();

function read(svg: string): readonly ThemedClass[] {
  if (!svg.includes(PREFIX)) return NONE;
  const classes = new Map<string, ThemedClass>();
  for (const [name, plain, link, changes] of svg.matchAll(CLASS)) {
    const theme = (link ? (link === 'Hyperlink' ? 'hlink' : 'folHlink') : plain!.toLowerCase().replace('text', 'tx').replace('background', 'bg')) as ThemeColorName;
    const made = [...changes!.matchAll(/_([a-z][A-Za-z]*)_(\d+)/g)].map(([, change, percent]) => [change!, Number(percent) / 100] as const);
    classes.set(name, { name, color: { theme, ...(made.length && { changes: made }) } });
  }
  return [...classes.values()];
}

export const themedId = (id: string, colors: readonly { readonly name: string; readonly rgb: string }[]): string =>
  `${id}#${colors.map(({ name, rgb }) => `${name}=${rgb}`).join('&')}`;

// The picture that a scene means, whose id may be such a one.
export function mediaOf(media: Readonly<Record<string, Media>>, id: string): Media | undefined {
  const at = id.indexOf(`#${PREFIX}`), one = entryOf(media, at < 0 ? id : id.slice(0, at));
  if (!one || at < 0) return one;
  const said = id.slice(at + 1), last = colored.get(one);
  if (last?.said === said) return last.media;                               // the same object, so that it is loaded once
  const rules = said.split('&').map((rule) => { const [name, rgb] = rule.split('='); return `.${name}{${name!.includes('_Stroke') ? 'stroke' : 'fill'}:#${rgb}}`; }).join('');
  const svg = new TextDecoder().decode(one.data), end = svg.lastIndexOf('</'), prefix = svg.slice(end + 2).split('svg')[0]!; // <svg:svg>
  const made = { ...one, data: new TextEncoder().encode(`${svg.slice(0, end)}<${prefix}style>${rules}</${prefix}style>${svg.slice(end)}`) };
  colored.set(one, { said, media: made });
  return made;
}
const colored = new WeakMap<Media, { readonly said: string; readonly media: Media }>();
