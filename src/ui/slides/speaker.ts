// For whoever speaks: the slide that is seen, what comes next, the notes, and how long it has taken. The show is one, and this is another
// look at it: in a window of its own, for a second screen, or around the show itself, where the others have screens of their own.
import { h, onPress, setStyle } from '../kit/dom.ts';
import { back, currentSlide, next, progressOf, type ShowState } from '../../slides/show/state.ts';
import { paintNext, paintShow } from '../../slides/show/paint.ts';
import { now, type Show } from './present.ts';

export interface Speaker { changed(): void; close(): void; readonly stage?: HTMLElement } // where the show itself goes

const STYLES = `
  * { box-sizing: border-box; } body { margin: 0; height: 100vh; display: grid; grid-template: auto minmax(0, 1fr) / minmax(0, 3fr) minmax(0, 2fr); gap: 16px; padding: 16px; background: #17191d; color: #e8eaee; font: 18px/1.5 system-ui, sans-serif; outline: none; }
  header { grid-column: 1 / -1; display: flex; gap: 24px; align-items: center; font-variant-numeric: tabular-nums; } header b { font-size: 26px; font-weight: 600; } header span { flex: 1; color: #a3a9b5; }
  button { height: 38px; padding: 0 16px; border: 0; border-radius: 6px; background: #2b2f36; color: inherit; font: inherit; font-size: 15px; cursor: pointer; } button:hover { background: #363b44; }
  canvas { width: 100%; display: block; background: #000; } section { display: flex; flex-direction: column; gap: 16px; min-height: 0; } pre { flex: 1; margin: 0; overflow: auto; white-space: pre-wrap; font: inherit; }
`;

export function openSpeaker(show: Show, closed: () => void): Speaker | undefined {
  const other = window.open('', '', 'popup,width=1100,height=720');
  if (!other) return undefined;            // the browser does not let us
  const { time, place, notes, after, tell, showNext } = partsOf(show), here = canvasFor(show, 1200), button = (label: string, act: () => void): HTMLElement => { const one = h('button', { type: 'button' }, label); one.addEventListener('click', act); return one; };
  other.document.title = 'Speaker';
  other.document.head.append(h('style', {}, STYLES));
  other.document.body.append(h('header', {}, time, place, button('Start the time again', () => { tell(now()); }), button('Previous', () => { show.act(back(show.deck, show.state, now())); }), button('Next', () => { show.act(next(show.deck, show.state, now())); })), h('section', {}, here), h('section', {}, after, notes));
  const changed = (): void => {
    const { state, deck, environment } = show, moment = currentSlide(deck, state) ? paintShow(deck, state, now() + 1e6, environment) : [];
    showNext();
    void show.load(moment).then(() => { if (isStill(show, state)) show.draw(here, moment); });
  };
  const timer = setInterval(() => { if (other.closed) end(); else tell(); }, 250);
  const end = (): void => { clearInterval(timer); if (!other.closed) other.close(); closed(); };
  other.document.addEventListener('keydown', (event) => { if (show.press(event)) event.preventDefault(); });
  other.addEventListener('pagehide', () => { clearInterval(timer); closed(); });
  changed();
  return { changed, close: end };
}

// Around the show, in the page: the slide goes on `stage`, and is the show itself.
export function besideShow(show: Show, screen: HTMLElement): Speaker {
  const { time, place, notes, after, tell, showNext } = partsOf(show), stage = h('div', { class: 'to-now' });
  const button = (label: string, act: () => void): HTMLElement => { const one = h('button', { type: 'button' }, label); onPress(one, act); return one; };
  screen.classList.add('to-speaks');
  screen.append(stage, h('header', {}, time, place, button('Previous', () => { show.act(back(show.deck, show.state, now())); }), button('Next', () => { show.act(next(show.deck, show.state, now())); }), button('End show', () => { show.stop(); })), h('section', {}, after, notes));
  const timer = setInterval(() => { tell(); }, 250);
  return {
    stage, close() { clearInterval(timer); },
    changed() {
      setStyle(stage, { '--shape': `${show.deck.width} / ${show.deck.height}` });
      showNext();
    },
  };
}

const canvasFor = ({ deck }: Show, width: number): HTMLCanvasElement => h('canvas', { width, height: Math.round(width * deck.height / deck.width) });
const isStill = (show: Show, { slide, clicks }: ShowState): boolean => slide === show.state.slide && clicks.length === show.state.clicks.length;

// What both have. `tell(since)` begins to count the time anew.
function partsOf(show: Show) {
  const after = canvasFor(show, 800), time = h('b', {}), place = h('span', {}), notes = h('pre', {});
  let began = show.state.started, seen: string | undefined;
  const tell = (since = began): void => {
    const { slide, slides, step, steps } = progressOf(show.deck, show.state, now()), seconds = Math.max(0, Math.floor(now() - since));
    began = since;
    time.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    place.textContent = `Slide ${slide} of ${slides}${steps ? `, step ${step} of ${steps}` : ''}`;
  };
  const showNext = (): void => {
    const { state } = show, coming = paintNext(show.deck, state, show.environment) ?? [];
    tell();
    notes.textContent = show.notes;
    if (seen !== state.slide) notes.scrollTop = 0;
    seen = state.slide;
    void show.load(coming).then(() => { if (isStill(show, state)) show.draw(after, coming); });
  };
  return { after, time, place, notes, tell, showNext };
}
