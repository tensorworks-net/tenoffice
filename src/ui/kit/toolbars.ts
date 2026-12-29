// The toolbars as data: which there are, in which order, and what is in each. That is all there is to know of them, so whoever uses the
// library gives others, somebody who works with it changes them (`customize.ts`), and they are kept as JSON.
export interface Bar {
  readonly id: string;
  readonly label: string;                  // for the button that it becomes where there is no room for it
  readonly icon?: string;                  // the name of a control, whose icon that button has
  readonly items: readonly string[];       // names of controls
  readonly row?: number;                   // 1 for a second row, and so on; -1 for the corner at the bottom
  readonly when?: string;                  // it is there only then: in a `table`, with a `drawing` selected, while one is only `reading`
  readonly folds?: true;                   // it is a button that opens it, also where there would be room
  readonly hidden?: boolean;
  readonly own?: true;                     // somebody added it, so it can be thrown away
}
export type Toolbars = readonly Bar[];

// What was kept, for an application that has gone on since: toolbars that are new are added, controls that are gone are left out.
export function mended(kept: unknown, standard: Toolbars, has: (id: string) => boolean): Toolbars {
  if (!Array.isArray(kept)) return standard;
  const bars = kept.filter((bar): bar is Bar => typeof bar === 'object' && bar !== null && typeof (bar as Bar).id === 'string' && Array.isArray((bar as Bar).items)).map((bar) => {
    const { when, icon, folds } = standard.find(({ id }) => id === bar.id) ?? bar;
    return { ...bar, label: String(bar.label ?? ''), items: bar.items.filter((item) => typeof item === 'string' && has(item)), ...(when !== undefined && { when }), ...(icon !== undefined && { icon }), ...(folds && { folds }) };
  });
  const known = new Set(bars.map(({ id }) => id));
  return [...bars, ...standard.filter(({ id }) => !known.has(id))];
}

// The rows above the document, one of them always. -1 is not above it.
export const rowsOf = (bars: Toolbars): readonly number[] => [...new Set([0, ...bars.filter(({ hidden }) => !hidden).map(({ row = 0 }) => row)])].sort((a, b) => a - b);

const change = (bars: Toolbars, id: string, to: (bar: Bar) => Bar): Toolbars => bars.map((bar) => (bar.id === id ? to(bar) : bar));

export const setBar = (bars: Toolbars, id: string, to: Partial<Omit<Bar, 'id'>>): Toolbars => change(bars, id, (bar) => ({ ...bar, ...to }));
export const removeBar = (bars: Toolbars, id: string): Toolbars => bars.filter((bar) => bar.id !== id);

export function addBar(bars: Toolbars, label: string): { readonly bars: Toolbars; readonly id: string } {
  let number = 1;
  while (bars.some(({ id }) => id === `own-${number}`)) number++;
  const id = `own-${number}`, bar: Bar = { id, label, items: [], own: true };
  const at = bars.findIndex(({ when }) => when !== undefined); // before those that come and go
  return { id, bars: at < 0 ? [...bars, bar] : [...bars.slice(0, at), bar, ...bars.slice(at)] };
}

export function moveBar(bars: Toolbars, id: string, to: number): Toolbars {
  const bar = bars.find((other) => other.id === id), others = removeBar(bars, id);
  return bar ? [...others.slice(0, to), bar, ...others.slice(to)] : bars;
}

export const removeItem = (bars: Toolbars, id: string, at: number): Toolbars => change(bars, id, (bar) => ({ ...bar, items: bar.items.filter((_, i) => i !== at) }));
export const addItem = (bars: Toolbars, id: string, item: string, at = Infinity): Toolbars =>
  change(bars, id, (bar) => (bar.items.includes(item) ? bar : { ...bar, items: [...bar.items.slice(0, at), item, ...bar.items.slice(at)] }));

// From one place to another, of the same toolbar or of another one. `to` counts as before it was taken out.
export function moveItem(bars: Toolbars, from: { readonly bar: string; readonly at: number }, to: { readonly bar: string; readonly at: number }): Toolbars {
  const item = bars.find(({ id }) => id === from.bar)?.items[from.at];
  if (item === undefined) return bars;
  if (from.bar !== to.bar && bars.find(({ id }) => id === to.bar)?.items.includes(item)) return bars;
  return addItem(removeItem(bars, from.bar, from.at), to.bar, item, from.bar === to.bar && to.at > from.at ? to.at - 1 : to.at);
}
