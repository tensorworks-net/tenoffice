// Commands that take several steps.
import { select } from '../../../core/text/edit/selection.ts';
import { insertPageNumber } from '../../../word/edit/fields.ts';
import { formatParagraphs } from '../../../word/edit/format.ts';
import { openHeader, sectionsIn, setSectionProps, type HeaderKind } from '../../../word/edit/sections.ts';
import { enter } from '../../../word/edit/text.ts';
import type { WordUi } from '../ui.ts';

// To the header or footer of the page that somebody is on, which is made if there is none, and from there back to the text.
export async function goToHeader(ui: WordUi, kind: HeaderKind): Promise<void> {
  if (ui.at.focus.path[0] === 'headers') {
    ui.select(ui.cameFrom ?? select(['body'], 0));
    return;
  }
  ui.cameFrom = ui.at;
  const section = sectionsIn(ui.document, ui.at)[0]?.index ?? 0;
  ui.text((document) => openHeader(document, { section, kind, variant: 'default' }));
  ui.focus();
}

export async function numberPages(ui: WordUi, kind: HeaderKind): Promise<void> {
  const from = ui.at, section = sectionsIn(ui.document, from)[0]?.index ?? 0;
  ui.text((document) => openHeader(document, { section, kind, variant: 'default' }), 'numbers');
  ui.text((document, at) => formatParagraphs(document, at, { align: 'center' }), 'numbers');
  ui.text((document, at) => insertPageNumber(document, at), 'numbers');
  ui.select(from);
}

export function insertRule(ui: WordUi): void {
  ui.text((document, at) => formatParagraphs(document, at, { borderBottom: { style: 'single', width: 0.75, space: 1, color: { auto: true } } }), 'rule');
  ui.text((document, at) => enter(document, at), 'rule');
  ui.text((document, at) => formatParagraphs(document, at, { borderBottom: null }), 'rule');
}

export const titlePage = (ui: WordUi, differs: boolean): boolean => ui.text((document, at) => setSectionProps(document, at, { firstPageDiffers: differs }));
