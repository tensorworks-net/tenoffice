// Links of words and of drawings: to an address, to another slide, or to where the show goes next.
import { isCaret } from '../../core/text/edit/selection.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import { plainText } from '../../core/text/text.ts';
import { setProperties } from '../../core/drawing/edit/look.ts';
import { linkAt, setLink } from '../../slides/edit/text.ts';
import { slideLinks } from '../../slides/resolve/links.ts';
import type { Presentation, Slide } from '../../slides/model.ts';
import { ask } from '../kit/form.ts';
import { openUrl, urlOf } from '../text/links.ts';
import type { SlidesUi } from './ui.ts';

const PLACES = [['nextslide', 'Next slide'], ['previousslide', 'Previous slide'], ['firstslide', 'First slide'], ['lastslide', 'Last slide'], ['endshow', 'End of the show']] as const;

// What a slide is called in lists.
export function titleOf({ shapes }: Slide, index: number): string {
  const title = shapes.find((shape) => shape.type === 'shape' && (shape.placeholder?.type === 'title' || shape.placeholder?.type === 'centeredTitle')), text = title?.type === 'shape' && title.text ? plainText(title.text).replace(/\s+/g, ' ').trim() : '';
  return text ? `${index + 1}. ${text.length > 60 ? `${text.slice(0, 59)}…` : text}` : `Slide ${index + 1}`;
}

const linkOf = (ui: SlidesUi): Hyperlink | undefined => (ui.isWriting && ui.at ? linkAt(ui.document, ui.at)?.link : ui.drawn.find(({ link }) => link)?.link);

function give(ui: SlidesUi, link: Hyperlink | null, text?: string): void {
  if (ui.isWriting) ui.text((document, at) => setLink(document, at, link, text));
  else ui.drawings((document, selection) => setProperties(document, selection, { link }));
}

export async function editLink(ui: SlidesUi): Promise<void> {
  const there = linkOf(ui), { slides } = ui.document, needsText = ui.isWriting && ui.at !== undefined && isCaret(ui.at) && !there;
  const target = there?.anchor === undefined ? undefined : idOf(ui.document, there.anchor), before = PLACES.some(([action]) => action === there?.action) ? there!.action! : target ?? '';
  const given = await ask(ui.kit, 'Link', {
    fields: {
      url: { kind: 'text', label: 'Address', value: there?.url ?? '', hint: 'example.com' },
      ...(needsText && { text: { kind: 'text', label: 'Text', value: '' } as const }),
      place: { kind: 'choice', label: 'Or a place in this presentation', value: before, options: [['', 'None'], ...PLACES, ...slides.map((slide, i) => [slide.id, titleOf(slide, i)] as const)] },
    },
    done: there ? 'Change' : 'Add link',
  }) as { readonly url: string; readonly text?: string; readonly place: string } | undefined;
  if (!given) return;
  const { url, text, place } = given, isAction = PLACES.some(([action]) => action === place), link: Hyperlink | null = isAction ? { action: place } : place ? { anchor: place } : url.trim() ? { url: urlOf(url) } : null;
  give(ui, link, text?.trim() || (needsText ? url.trim() || 'Link' : undefined));
}

export const removeLink = (ui: SlidesUi): void => { give(ui, null); };
export const hasLink = (ui: SlidesUi): boolean => linkOf(ui) !== undefined;

const idOf = ({ slides }: Presentation, anchor: string): string | undefined => slideLinks(slides, (id) => (slides.some((slide) => slide.id === id) ? id : undefined))(anchor);

export function follow(ui: SlidesUi, link = linkOf(ui)): void {
  const { slides } = ui.document;
  if (!link) return;
  const { action, anchor } = link, target = anchor === undefined ? undefined : idOf(ui.document, anchor);
  if (target !== undefined) ui.go(slides.findIndex(({ id }) => id === target));
  else if (action === 'nextslide') ui.go(ui.index + 1);
  else if (action === 'previousslide') ui.go(ui.index - 1);
  else if (action === 'firstslide') ui.go(0);
  else if (action === 'lastslide') ui.go(slides.length - 1);
  else openUrl(link.url, ui.options);
}
