// Days since the end of 1899, the time being the part of the day: as in Excel, but without its false leap day in 1900.
const DAY = 86_400_000, START = Date.UTC(1899, 11, 30);

export const dayOf = (year: number, month: number, day: number): number => Math.round((Date.UTC(year, month - 1, day) - START) / DAY);
export const dateOf = (days: number): Date => new Date(START + Math.round(days * 86_400) * 1000);

// '2015-07-06T00:00:00', as files have it
export function daysOf(text: string): number | undefined {
  const parts = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d))?)?/.exec(text)?.slice(1).map((one) => Number(one ?? 0));
  if (!parts) return undefined;
  const [year, month, day, hours, minutes, seconds] = parts as [number, number, number, number, number, number];
  return dayOf(year, month, day) + (hours * 3600 + minutes * 60 + seconds) / 86_400;
}
