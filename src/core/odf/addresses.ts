// Addresses of cells as attributes have them (§18.3.1): '$Sheet1.$A$1:.$B$5', and lists of them with spaces between ↔
// the way of formulas here, "Sheet1!$A$1:$B$5".

const PART = /^(?:(\$)?('(?:[^']|'')*'|[^.'!]*)\.)?(\$?[A-Za-z]{1,3}\$?\d+|\$?[A-Za-z]{1,3}|\$?\d+)$/;

export function splitAddresses(text: string | undefined): string[] {
  return text?.match(/(?:'(?:[^']|'')*'|[^\s'])+/g) ?? [];
}

const unquote = (name: string): string => (name.startsWith("'") ? name.slice(1, -1).replaceAll("''", "'") : name);
export const quoteSheet = (name: string): string => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && !/^[A-Za-z]{1,3}\d+$|^R\d*(?:C\d*)?$|^C\d*$/i.test(name) ? name : `'${name.replaceAll("'", "''")}'`);

export interface CellAddress {
  readonly sheet?: string;
  readonly lastSheet?: string;             // of a range over several sheets
  readonly cells: string;                  // '$A$1:$B$5'
}

export function parseAddress(text: string | undefined): CellAddress | undefined {
  if (!text) return undefined;
  const [first = '', second] = text.trim().match(/(?:'(?:[^']|'')*'|[^:'])+/g) ?? [], from = PART.exec(first), to = second === undefined ? undefined : PART.exec(second);
  if (!from || (second !== undefined && !to)) return undefined;
  const sheet = from[2] ? unquote(from[2]) : undefined, last = to?.[2] ? unquote(to[2]) : undefined, cells = from[3]! + (to && to[3] !== from[3] ? `:${to[3]}` : '');
  return { ...(sheet !== undefined && { sheet }), ...(last !== undefined && last !== sheet && { lastSheet: last }), cells };
}

export function toFormula(text: string | undefined): string | undefined {
  const parts = splitAddresses(text).flatMap((part) => {
    const address = parseAddress(part);
    if (!address) return [];
    const { sheet, lastSheet, cells } = address;
    return [sheet === undefined ? cells : `${lastSheet === undefined ? quoteSheet(sheet) : quoteSheet(`${sheet}:${lastSheet}`)}!${cells}`];
  });
  return parts.length > 1 ? `(${parts.join(',')})` : parts[0];
}

const RANGE = /^((?:'(?:[^']|'')*'|[^!']+)!)?(\$?[A-Za-z]{1,3}\$?\d+|\$?[A-Za-z]{1,3}|\$?\d+)(?::(\$?[A-Za-z]{1,3}\$?\d+|\$?[A-Za-z]{1,3}|\$?\d+))?$/;

// Undefined for formulas that are more than cells.
export function toAddresses(formula: string | undefined, sheet?: string): string | undefined {
  if (!formula) return undefined;
  const parts = formula.replace(/^=/, '').replace(/^\((.*)\)$/, '$1').match(/(?:'(?:[^']|'')*'|[^,'])+/g) ?? [], out: string[] = [];
  for (const part of parts) {
    const match = RANGE.exec(part.trim());
    if (!match) return undefined;
    const [, name, from, to] = match, own = name ? unquote(name.slice(0, -1)) : sheet;
    out.push(`${own === undefined ? '' : quoteSheet(own)}.${from}${to ? `:${own === undefined ? '' : quoteSheet(own)}.${to}` : ''}`);
  }
  return out.length ? out.join(' ') : undefined;
}
