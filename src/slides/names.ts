// Slides in ODP and custom shows in all three formats need distinct names. Remember the last suffix so a run of
// identical names takes linear time. In PPT there is a limit in UTF-16 units on the name of the selected show.
export function distinctNames(suffix: (n: number) => string = (n) => ` (${n})`): (wanted: string, limit?: number) => string {
  const taken = new Map<string, number>();
  return (wanted, limit = Infinity) => {
    const fit = (end: string) => wanted.length + end.length <= limit ? wanted + end : wanted.slice(0, limit - end.length).replace(/[\uD800-\uDBFF]$/, '') + end;
    const base = fit('');
    let name = base, n = taken.get(base) ?? 1;
    while (taken.has(name)) name = fit(suffix(++n));
    taken.set(name, 1);
    taken.set(base, n);
    return name;
  };
}
