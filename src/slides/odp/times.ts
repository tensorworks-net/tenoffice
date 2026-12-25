// Times of animations: '0.5s', '500ms', '1min', 'PT00H00M00.5S', '00:00:05', 'indefinite'.
import { entryOf } from '../../core/entries.ts';
import { duration, round } from '../../core/odf/values.ts';

const UNITS: Readonly<Record<string, number>> = { h: 3600, min: 60, s: 1, ms: 0.001, '': 1 };

export function readTime(text: string | undefined): number | 'indefinite' | undefined {
  const said = text?.trim() ?? '';
  if (said === 'indefinite') return said;
  const [, number, unit = ''] = /^([+-]?[\d.]+(?:e[+-]?\d+)?)(h|min|s|ms)?$/i.exec(said) ?? [];
  if (number !== undefined) return finite(Number(number) * entryOf(UNITS, unit)!);
  if (/^\d+(:\d+)+(\.\d+)?$/.test(said)) return finite(said.split(':').reduce((sum, part) => sum * 60 + Number(part), 0));
  return duration(said);
}
const finite = (value: number): number | undefined => (Number.isFinite(value) ? round(value, 9) : undefined);

export const writeTime = (time: number | 'indefinite'): string => (time === 'indefinite' ? time : `${round(time, 9)}s`);
