// The pictures of something that is pasted. Its page only says where they are, unless they are in it.
import { toBase64 } from '../base64.ts';
import { elements, isElement, type XmlElement } from '../package/xml.ts';
import { parseHtml } from './parse.ts';

// Whether there is nothing but one picture: what "Copy image" gives in a browser, which puts the picture itself beside it.
export function isOnlyPicture(html: string): boolean {
  let pictures = 0, hasText = false;
  const look = (element: XmlElement): void => {
    if (/^(?:head|script|style|title|template)$/.test(element.name)) return;
    if (element.name === 'img') pictures++;
    hasText ||= element.name === 'table' || element.children.some((node) => typeof node === 'string' && /\S/.test(node));
    for (const child of element.children) if (isElement(child)) look(child);
  };
  look(parseHtml(html));
  return pictures === 1 && !hasText;
}

// Fetches a picture, if the application lets it be fetched: whoever has it then knows that it was pasted.
export type LoadPicture = (url: string) => Promise<Blob | undefined>;

const MOST = 100, LONGEST = 15_000;        // milliseconds for all of them
const IMAGE = /(<img\b(?:[^<>"']|"[^"]*"|'[^']*')*?\ssrc\s*=\s*)("https?:[^"]*"|'https?:[^']*')/gi;

// The page with the pictures in it that can be had in time. The others stay as they are.
export async function withPictures(html: string, load: LoadPicture): Promise<string> {
  const urls = new Set(Array.from(html.matchAll(IMAGE), ([, , quoted]) => inside(quoted!))), found = new Map<string, string>();
  if (!urls.size) return html;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((done) => { timer = setTimeout(done, LONGEST); });
  await Promise.race([late, Promise.all([...urls].slice(0, MOST).map(async (written) => {
    try {
      const { attributes: { src = '' } } = [...elements(bodyOf(parseHtml(`<img src="${written}">`)))][0]!, picture = await load(src);
      if (picture && /^image\/[\w.+-]+$/.test(picture.type)) found.set(written, `"data:${picture.type};base64,${toBase64(new Uint8Array(await picture.arrayBuffer()))}"`);
    } catch { /* it is not to be had */ }
  }))]);
  clearTimeout(timer);
  return html.replace(IMAGE, (_, before: string, quoted: string) => before + (found.get(inside(quoted)) ?? quoted));
}
const inside = (quoted: string): string => quoted.slice(1, -1).replaceAll('"', '&quot;');
const bodyOf = (root: XmlElement): XmlElement => [...elements(root)].find(({ name }) => name === 'body') ?? root;
