// Excel measures the limit of a cell in UTF-16 units. Keep a surrogate pair together at the cut.
export const LONGEST_TEXT = 32_767;

export function textEnd(text: string, limit: number): number {
  if (limit >= text.length) return text.length;
  return text.codePointAt(limit - 1)! > 0xffff ? limit - 1 : limit;
}

export const visibleText = (text: string): string => text.slice(0, textEnd(text, LONGEST_TEXT));
