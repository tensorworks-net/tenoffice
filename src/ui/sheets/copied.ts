// What the selected cells come to, each number of it to be copied.
import { menuOf } from '../kit/content.ts';
import type { Entries } from '../kit/control.ts';
import { copy } from '../kit/icons/base.ts';
import { inWords } from './summary.ts';
import type { SheetsUi } from './ui.ts';

export function openSummary(ui: SheetsUi, anchor: HTMLElement): void {
  const { summary, options: { locale } } = ui;
  if (!summary) return;
  const { count, numbers, sum, least, greatest, code } = summary, all: readonly (readonly [string, number, string])[] = [
    ...(numbers ? [['Sum', sum, code], ['Average', sum / numbers, code], ['Smallest', least, code], ['Largest', greatest, code], ['Numbers', numbers, 'General']] as const : []), ['Count', count, 'General'],
  ];
  const entries: Entries<SheetsUi> = all.map(([label, value, how]) => ({ label, icon: copy, note: inWords(value, how, locale), run: async () => { await navigator.clipboard.writeText(String(value)); ui.kit.say('Copied'); } }));
  ui.kit.open({ anchor, content: menuOf(ui.shell, entries), label: 'Of the selected cells', role: 'menu', width: 230 });
}
