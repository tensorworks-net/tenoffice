// Several people on one drawing: where the others are, what they have selected, what they are dragging, and where they point. What
// they have changed goes the way of all changes (`Editor.changes` and `merge`), and this beside it, which nobody needs to keep:
//
//   const others = ui.seeOthers({ name: 'Ann', color: '#c2185b' }, (sign) => …send it to the others…);
//   others.receive(sign);                 // that somebody has sent
//   others.forget();                      // the line to them is lost
//   others.close();                       // tells them that one is gone
import { Presence, type Person } from '../../core/edit/presence.ts';
import { Pulse } from '../../core/edit/pulse.ts';
import type { ChartSelection } from '../../visio/input/index.ts';
import { type Drawn, drawnOf, isDrawn, named } from '../../visio/input/drawn.ts';
import { Laser } from './laser.ts';
import { isChartSelection } from './others.ts';
import type { ChartUi } from './ui.ts';

type Point = readonly [x: number, y: number];
// Plain data.
export type ChartSign =
  | { readonly kind: 'at'; readonly sign: unknown }
  | { readonly kind: 'point'; readonly client: number; readonly page?: string; readonly point?: Point }
  | { readonly kind: 'laser'; readonly client: number; readonly page: string; readonly point: Point; readonly isNew: boolean }
  | { readonly kind: 'drawn'; readonly client: number; readonly drawn?: Drawn };

export interface Others {
  receive(sign: unknown): void;            // takes anything, for it comes from others
  repeat(): void;                          // says once more where one is, to somebody who has just come
  forget(): void;                          // they have gone and could not say so
  close(): void;
}

const EVERY = 50;                          // milliseconds between two places of the pointer

interface Told { point?: Point | undefined; page?: string | undefined; drawn?: Drawn | undefined }

export function seeOthers(ui: ChartUi, who: Person, send: (sign: ChartSign) => void): Others {
  const { client } = ui.editor, told = new Map<number, Told>(), lasers = new Map<number, Laser>();
  const presence = new Presence<ChartSelection>(ui.editor, who, (sign) => { send({ kind: 'at', sign }); }, { every: EVERY, isSelection: isChartSelection });
  const show = (): void => { ui.others = presence.others.map(({ client: whose, ...other }) => ({ ...other, ...told.get(whose) })); };
  const off = [presence.subscribe((others) => {
    for (const [whose, laser] of lasers) if (!others.some((other) => other.client === whose)) { laser.stop(); lasers.delete(whose); told.delete(whose); }
    show();
  }), ui.editor.on(show)];

  let point: Point | undefined, drawn: Drawn | undefined;
  const pointing = new Pulse(EVERY, () => { send({ kind: 'point', client, ...(point && ui.sheet && { page: ui.sheet.id, point }) }); });
  const drawing = new Pulse(EVERY, () => { send({ kind: 'drawn', client, ...(drawn && { drawn: named(ui.document, drawn) }) }); });
  ui.onPoint = (at) => { point = at; pointing.ask(); };
  ui.onLaser = (x, y, isNew) => { if (ui.sheet) send({ kind: 'laser', client, page: ui.sheet.id, point: [x, y], isNew }); };
  let last: unknown;
  const look = (): void => {
    const { own } = ui;
    if (own === last) return;
    last = own;
    const now = drawnOf(ui.document, own, ui.index);
    if (!now && !drawn) return;
    drawn = now;
    drawing.ask();
  };
  ui.painting.add(look);
  // What is selected is told as it changes, not only with the next edit.
  const select = (): void => { presence.update(); };
  ui.painting.add(select);

  function pointed(whose: number, page: string, [x, y]: Point, isNew: boolean): void {
    if (page !== ui.sheet?.id) return;
    let laser = lasers.get(whose);
    if (!laser) { lasers.set(whose, laser = new Laser((at) => ui.view.placeOf(at))); ui.view.bench.append(laser.canvas); }
    laser.add(x, y, isNew);
  }
  return {
    receive(sign) {
      if (typeof sign !== 'object' || sign === null || !('kind' in sign)) return;
      if (sign.kind === 'at') { presence.receive('sign' in sign ? sign.sign : undefined); return; }
      if (!('client' in sign) || !Number.isSafeInteger(sign.client) || sign.client === client) return;
      const whose = sign.client as number, at = 'point' in sign && isPoint(sign.point) ? sign.point : undefined, page = 'page' in sign && typeof sign.page === 'string' ? sign.page : undefined;
      if (sign.kind === 'laser') { if (at && page !== undefined) pointed(whose, page, at, 'isNew' in sign && sign.isNew === true); return; }
      if (sign.kind === 'point') told.set(whose, { ...told.get(whose), point: at, page });
      else if (sign.kind === 'drawn') told.set(whose, { ...told.get(whose), drawn: 'drawn' in sign && isDrawn(sign.drawn) ? sign.drawn : undefined });
      else return;
      show();
    },
    repeat() { presence.repeat(); pointing.ask(); },
    forget() { told.clear(); presence.forget(); },
    close() {
      pointing.stop();
      drawing.stop();
      for (const end of off) end();
      ui.painting.delete(look);
      ui.painting.delete(select);
      ui.onPoint = ui.onLaser = undefined;
      presence.close();
      for (const laser of lasers.values()) laser.stop();
      ui.others = [];
    },
  };
}
const isPoint = (value: unknown): value is Point => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
