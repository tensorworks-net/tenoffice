// Text with a delimiter between fields: taken apart as Excel does it, and put together again.

export const DELIMITERS = [',', ';', '\t', '|'] as const;

// Calls back for each record. A field that begins with a quote ends with one, and may hold delimiters and line breaks;
// what stands between that and the next delimiter belongs to it all the same.
export function scanFields(text: string, delimiter: string, record: (fields: string[], quoted: boolean) => boolean | void): void {
  const length = text.length, code = delimiter.charCodeAt(0);
  let at = 0, fields: string[] = [], hasQuotes = false;
  while (at < length) {
    let field = '';
    if (text.charCodeAt(at) === 34 /* " */) {
      hasQuotes = true;
      at++;
      for (;;) {
        const end = text.indexOf('"', at);
        if (end < 0) { field += text.slice(at); at = length; break; }
        field += text.slice(at, end);
        at = end + 1;
        if (text.charCodeAt(at) !== 34) break;
        field += '"';
        at++;
      }
    }
    let end = at;
    for (; end < length; end++) {
      const char = text.charCodeAt(end);
      if (char === code || char === 10 || char === 13) break;
    }
    fields.push(end > at ? field + text.slice(at, end) : field);
    at = end + 1;
    if (end < length && text.charCodeAt(end) === code) {
      if (at === length) fields.push('');  // the file ends with a delimiter
      else continue;
    }
    if (text.charCodeAt(end) === 13 && text.charCodeAt(at) === 10) at++;
    if (record(fields, hasQuotes) === false) return;
    fields = [];
    hasQuotes = false;
  }
  if (fields.length) record(fields, hasQuotes);
}

const SAMPLE = 200_000, RECORDS = 100;     // of what is looked at

// The delimiter that splits the first records into the same number of fields, and into the most of them. In doubt
// `usual` wins, which is what the file's name says; tabs, which nobody uses for anything else, win wherever they are.
export function findDelimiter(text: string, usual: string = ','): string {
  const sample = text.length > SAMPLE ? text.slice(0, text.lastIndexOf('\n', SAMPLE) + 1 || SAMPLE) : text;
  let best = usual, most = 0;
  for (const delimiter of new Set([usual, ...DELIMITERS])) {
    const counts = new Map<number, number>();
    let records = 0;
    scanFields(sample, delimiter, (fields) => {
      if (fields.length === 1 && !fields[0]) return true;
      counts.set(fields.length, (counts.get(fields.length) ?? 0) + 1);
      return ++records < RECORDS;
    });
    // The share of records that have the commonest number of fields; a single field says nothing.
    const [width = 1, times = 0] = [...counts].reduce((a, b) => (b[0] > 1 && (a[0] === 1 || b[1] > a[1]) ? b : a), [1, 0]);
    const score =
      width > 1 ? (times / records) * (1 + Math.min(width, 20) / 100) + (delimiter !== usual ? 0 : usual === '\t' ? 1 : 0.05) : 0;
    if (score > most) [best, most] = [delimiter, score];
  }
  return best;
}

// `alone`: there is only one column, so anything that could be taken for a delimiter is in quotes.
export const quoted = (field: string, delimiter: string, alone = false): string =>
  field.includes(delimiter) || (alone && DELIMITERS.some((one) => field.includes(one))) || /["\r\n]|^\s|\s$/.test(field)
    ? `"${field.replaceAll('"', '""')}"`
    : field;
