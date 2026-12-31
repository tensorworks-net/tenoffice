// How the interface looks: panels of square buttons over the page, the menus of which are filled with one color and go on from the
// button that opened them. A host gives it its own colors with `--tenoffice-…`, those listed first below.
const LIGHT = { canvas: '#e3e6eb', surface: '#eef0f3', hover: '#cfd4dc', line: '#cdd2da', ink: '#141821', muted: '#5d6573', accent: '#2c5bd6', flyout: '#1f2a3d', lit: '#2d3b54' };
const DARK: typeof LIGHT = { canvas: '#131619', surface: '#1c2026', hover: '#262b33', line: '#2b3139', ink: '#e6e9ee', muted: '#949dab', accent: '#8cb0ff', flyout: '#24324b', lit: '#334564' };
const colors = (of: typeof LIGHT): string => Object.entries(of).map(([name, color]) => `--to-${name}: var(--tenoffice-${name}, ${color});`).join(' ');

// The rows of a menu or a list that have a color now: those that are on, and those that the pointer or the keys are at.
const LIT = '.to-item:is([aria-checked=true], [aria-selected=true], [aria-expanded=true], [data-active], :hover, :focus-visible):not([disabled])';

export const STYLES = `
.to-office { ${colors(LIGHT)} --to-font: var(--tenoffice-font, system-ui, sans-serif);
  color-scheme: light; display: grid; grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr); position: relative; box-sizing: border-box; width: 100%; height: 100%; overflow: hidden;
  background: var(--to-canvas); color: var(--to-ink); font: 13px/1.4 var(--to-font); -webkit-tap-highlight-color: transparent; -webkit-text-size-adjust: 100%; }
.to-office[data-theme=dark] { ${colors(DARK)} color-scheme: dark; }
.to-office *, .to-office ::before, .to-office ::after { box-sizing: border-box; }
.to-office :is(button, input, select, textarea) { margin: 0; font: inherit; color: inherit; letter-spacing: inherit; }
.to-office [hidden], .to-office[data-read-only] :is(.to-top, .to-writes) { display: none !important; }

.to-top { display: grid; gap: 8px; padding: 8px; min-width: 0; z-index: 2; }
.to-row { display: flex; --to-gap: 8px; gap: var(--to-gap); min-width: 0; overflow-x: auto; scrollbar-width: none; }
.to-row:has(> [data-pinned]) { scroll-padding-left: calc(38px + var(--to-gap)); }
.to-bar { display: flex; flex: none; border: 1px solid var(--to-line); border-radius: 8px; background: var(--to-surface); box-shadow: 0 10px 15px -3px #0000001a, 0 4px 6px -4px #0000001a; }
.to-bar[data-pinned] { position: sticky; left: 0; z-index: 1; outline: var(--to-gap) solid var(--to-canvas); } /* in reach, also where there is no room for all the others */

.to-b { display: flex; flex: none; position: relative; align-items: center; justify-content: center; gap: 6px; min-width: 36px; height: 36px; padding: 0 8px; border: 0; border-radius: 0; background: none; color: var(--to-ink);
  font-size: 12px; white-space: nowrap; cursor: pointer; outline: none; touch-action: manipulation; user-select: none; -webkit-user-select: none; }
.to-b svg { flex: none; }
.to-b.to-value { min-width: 56px; font-variant-numeric: tabular-nums; }
.to-b.to-chevron { min-width: 18px; width: 18px; padding: 0; }
.to-bar > :first-child, .to-bar > :first-child > :first-child { border-top-left-radius: 7px; border-bottom-left-radius: 7px; }
.to-bar > :last-child, .to-bar > :last-child > :last-child { border-top-right-radius: 7px; border-bottom-right-radius: 7px; }
@media (hover: hover) { .to-b:hover { background: var(--to-hover); } }
.to-b:focus-visible { background: var(--to-hover); }
.to-office .to-b[disabled] { color: color-mix(in srgb, var(--to-muted) 50%, transparent); background: none; cursor: default; }
.to-office .to-b:is([aria-pressed=true], [aria-expanded=true]) { background: var(--to-flyout); color: #fff; }
.to-pair { display: flex; }
.to-color { padding-bottom: 5px; }
.to-color::before { content: ''; position: absolute; left: 9px; right: 9px; bottom: 5px; height: 4px; background: var(--color, transparent); box-shadow: inset 0 0 0 0.5px #8888; }

.to-select { display: flex; flex: none; position: relative; align-items: center; height: 36px; }
.to-select :is(input, button) { width: 100%; height: 36px; padding: 0 22px 0 10px; border: 0; border-radius: inherit; background: none; font-size: 13px; text-align: left; text-overflow: ellipsis; white-space: nowrap; overflow: hidden; outline: none; cursor: pointer; }
.to-select svg { position: absolute; right: 6px; pointer-events: none; }
@media (hover: hover) { .to-select:hover { background: var(--to-hover); } }
.to-select:focus-within { background: var(--to-hover); }
.to-select[data-open] { background: var(--to-flyout); color: #fff; }
.to-select[data-off] { color: color-mix(in srgb, var(--to-muted) 50%, transparent); background: none; pointer-events: none; }
.to-select + .to-select::before { content: ''; position: absolute; left: 0; top: 9px; bottom: 9px; width: 1px; background: var(--to-line); }

.to-flyout { position: fixed; inset: auto; z-index: 30; margin: 0; padding: 6px; border: 0; border-radius: 8px; color: #fff; color-scheme: dark; font: 13px/1.4 var(--to-font);
  box-shadow: 0 18px 36px -14px #00000080; outline: none; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: #ffffff59 transparent; max-width: calc(100vw - 16px); }
.to-flyout { --own: var(--to-flyout); background: var(--own); }
:is(.to-flyout, .to-curve)[data-depth='0'] { --own: var(--to-flyout); }
:is(.to-flyout, .to-curve)[data-depth='1'] { --own: var(--to-lit); }
:is(.to-flyout, .to-curve):is([data-depth='2'], [data-depth='3']) { --own: color-mix(in srgb, var(--to-lit) 86%, #fff); }
.to-flyout[data-at=right] { clip-path: inset(-64px -64px -64px 0); } /* no shadow on what it goes on from */
.to-flyout[data-at=left] { clip-path: inset(-64px 0 -64px -64px); }
.to-flyout[data-at=top] { clip-path: inset(-64px -64px 0 -64px); }
.to-curve { position: fixed; inset: auto; margin: 0; padding: 0; border: 0; pointer-events: none;
  background: radial-gradient(circle at var(--around), transparent calc(var(--size) - 0.5px), var(--own) var(--size)); }
.to-office [data-joined='0'] { --own: var(--to-flyout); }
.to-office [data-joined='1'] { --own: var(--to-lit); }
.to-office :is([data-joined='2'], [data-joined='3']) { --own: color-mix(in srgb, var(--to-lit) 86%, #fff); }
.to-office [data-joined] { background: var(--own) !important; color: #fff !important; }
.to-select[data-joined]::before, [data-joined] + .to-select::before { display: none; }
/* A pixel further than the edge where they meet, under the other: where a pixel is a fraction of the page's, a line would be seen between them. */
.to-office [data-square='bottom-left bottom-right'][data-joined] { box-shadow: 0 1px var(--own); }
.to-office [data-square='top-left top-right'][data-joined] { box-shadow: 0 -1px var(--own); }
.to-office [data-square='top-left bottom-left'][data-joined] { box-shadow: -1px 0 var(--own); }
.to-office [data-square='top-right bottom-right'][data-joined] { box-shadow: 1px 0 var(--own); }
.to-item { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 36px; padding: 4px 8px; border: 0; border-radius: 4px; background: none; color: #fff; text-align: left; white-space: nowrap; cursor: pointer; outline: none; touch-action: manipulation; user-select: none; -webkit-user-select: none; }
.to-item > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.to-item > kbd { font: inherit; font-size: 12px; color: #ffffffb8; }
@media (hover: none) and (pointer: coarse) { .to-item > kbd { display: none; } }
.to-item > svg, .to-item > i { flex: none; width: 18px; }
.to-flyout[data-way=left] .to-way, .to-item[data-way=left] > .to-way { transform: scaleX(-1); } /* the way it opens */
.to-flyout .to-item[data-way=right] > .to-way { transform: none; }
.to-plain > .to-item > i:first-child { display: none; }
.to-item > .to-box { display: grid; place-content: center; width: 20px; height: 20px; border: 1.5px solid #ffffffb3; color: var(--own, var(--to-flyout)); }
.to-box > svg { visibility: hidden; stroke-width: 3; }
.to-item[aria-checked=true] > .to-box { background: #fff; border-color: #fff; }
.to-item[aria-checked=true] > .to-box > svg { visibility: visible; }
@media (hover: hover) { .to-item:hover { background: #ffffff1a; } }
.to-item:focus-visible, .to-item[data-active] { background: #ffffff26; }
.to-item:is([aria-checked=true], [aria-selected=true]) { background: #ffffff29; }
@media (hover: hover) { .to-item:is([aria-checked=true], [aria-selected=true]):hover { background: #ffffff3d; } }
.to-item:is([aria-checked=true], [aria-selected=true]):is(:focus-visible, [data-active]) { background: #ffffff3d; }
/* Rows with a color that touch are one shape, with corners only where it ends. */
${LIT}:has(+ ${LIT}) { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
${LIT} + ${LIT} { border-top-left-radius: 0; border-top-right-radius: 0; }
.to-office .to-item[disabled] { opacity: 0.45; background: none; cursor: default; }
.to-list .to-item { min-height: 32px; }
.to-line { height: 1px; margin: 6px 8px; background: #ffffff33; }
.to-heading { padding: 8px 8px 4px; color: #ffffffb8; font-size: 12px; white-space: nowrap; }
.to-heading:first-child { padding-top: 4px; }

.to-flyout .to-bar { flex-wrap: wrap; border: 0; background: none; box-shadow: none; }
.to-office .to-flyout :is(.to-b, .to-select) { color: #fff; border-radius: 4px; }
@media (hover: hover) { .to-flyout :is(.to-b, .to-select):hover { background: #ffffff1a; } }
.to-flyout .to-b:is([aria-pressed=true], [aria-expanded=true]), .to-flyout .to-select[data-open] { background: #fff; color: var(--to-flyout); }
.to-flyout .to-b[disabled] { color: #ffffff66; }

.to-office [data-square~=top-left] { border-top-left-radius: 0 !important; }
.to-office [data-square~=top-right] { border-top-right-radius: 0 !important; }
.to-office [data-square~=bottom-right] { border-bottom-right-radius: 0 !important; }
.to-office [data-square~=bottom-left] { border-bottom-left-radius: 0 !important; }

.to-swatches { display: grid; grid-template-columns: repeat(10, 22px); gap: 3px; padding: 2px 6px 6px; }
.to-swatch { width: 22px; height: 22px; padding: 0; border: 0; border-radius: 3px; background: var(--color); box-shadow: inset 0 0 0 1px #ffffff40; cursor: pointer; outline: none; touch-action: manipulation; }
.to-swatch:is(:hover, :focus-visible, [aria-checked=true]) { box-shadow: inset 0 0 0 2px #fff, inset 0 0 0 3px #0008; }
.to-gallery { display: grid; grid-template-columns: repeat(var(--columns, 6), 1fr); gap: 2px; }
.to-tile { display: flex; align-items: center; justify-content: center; min-width: 36px; min-height: 36px; padding: 4px; border: 0; border-radius: 4px; background: none; color: #fff; cursor: pointer; outline: none; touch-action: manipulation; }
.to-tile:is(:hover, :focus-visible) { background: #ffffff26; }
.to-tile:is([aria-checked=true], [aria-pressed=true]) { background: #fff; color: var(--to-flyout); }
.to-office .to-tile[disabled] { opacity: 0.45; background: none; cursor: default; }
.to-sizes { outline: none; display: grid; grid-template-columns: repeat(var(--columns), 20px); gap: 3px; padding: 4px 6px; touch-action: none; }
.to-sizes i { height: 20px; border-radius: 2px; background: #ffffff1f; }
.to-sizes i[data-in] { background: #fff; }

.to-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; padding: 6px; }
.to-form > * { grid-column: 1 / -1; min-width: 0; }
.to-form > [data-half] { grid-column: auto; }
.to-form label { display: grid; gap: 4px; font-size: 12px; color: #ffffffd9; }
.to-form label.to-tick { display: flex; align-items: center; gap: 8px; min-height: 24px; font-size: 13px; color: #fff; cursor: pointer; }
.to-field { width: 100%; min-width: 0; height: 32px; padding: 0 8px; border: 1px solid #ffffff38; border-radius: 6px; background: #ffffff1f; color: #fff !important; font-size: 13px !important; outline: none; }
textarea.to-field { height: auto; min-height: 72px; padding: 6px 8px; resize: vertical; }
select.to-field option { background: var(--to-surface); color: var(--to-ink); }
input[type=color].to-field { padding: 3px; cursor: pointer; }
.to-field::placeholder { color: #ffffff99; }
.to-field:focus { background: #0000002e; border-color: #ffffffd9; }
.to-field[aria-invalid=true] { border-color: #ff9d9d; }
.to-tick input { flex: none; width: 18px; height: 18px; accent-color: #fff; cursor: pointer; }
.to-actions { display: flex; justify-content: flex-end; gap: 8px; }
.to-do { height: 32px; padding: 0 14px; border: 0; border-radius: 6px; background: #ffffff1f; color: #fff; white-space: nowrap; cursor: pointer; outline: none; touch-action: manipulation; }
.to-do:is(:hover, :focus-visible) { background: #ffffff33; }
.to-office .to-do.to-primary { background: #fff; color: var(--to-flyout); }
.to-do.to-primary:is(:hover, :focus-visible) { background: #ffffffe0; }
.to-office .to-do[disabled] { opacity: 0.45; cursor: default; }
.to-saying { color: #ffffffb8; font-size: 12px; }

.to-dialog { width: min(var(--width, 420px), calc(100vw - 24px)); max-height: calc(100dvh - 24px); margin: auto; padding: 12px; border: 0; border-radius: 10px; background: var(--to-flyout); color: #fff; color-scheme: dark; font: 13px/1.4 var(--to-font);
  box-shadow: 0 24px 60px -12px #000000a6; outline: none; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: #ffffff59 transparent; }
.to-dialog::backdrop { background: #0000004d; }
.to-dialog > header { display: flex; align-items: center; justify-content: space-between; padding: 0 0 8px 6px; font-size: 15px; font-weight: 600; }

.to-tip { position: fixed; inset: auto; z-index: 40; margin: 0; padding: 6px 9px; border: 1px solid #8993a5; border-radius: 6px; background: #202632; color: #fff; font: 12px/1.4 var(--to-font); white-space: nowrap; pointer-events: none; box-shadow: 0 3px 10px #0003; overflow: visible; }
.to-tip kbd { margin-left: 8px; font: inherit; color: #ffffffb8; }

.to-main { display: grid; grid-template: minmax(0, 1fr) / auto minmax(0, 1fr) auto; grid-row: 2; position: relative; min-height: 0; }
.to-main > * { grid-row: 1; }
.to-view { position: relative; grid-column: 2; min-width: 0; overflow: auto; overscroll-behavior: contain; outline: none; }
.to-side { display: flex; flex-direction: column; grid-column: 3; width: 300px; max-width: 85vw; border-left: 1px solid var(--to-line); background: var(--to-surface); overflow: hidden; }
.to-side[data-at=left] { grid-column: 1; border: 0; border-right: 1px solid var(--to-line); width: 240px; }
.to-side > header { display: flex; align-items: center; justify-content: space-between; height: 44px; flex: none; padding: 0 4px 0 14px; font-weight: 600; }
.to-side > div { flex: 1; min-height: 0; overflow: auto; }
.to-side .to-form label { color: var(--to-muted); }
.to-side .to-field { border-color: var(--to-line); background: var(--to-canvas); color: var(--to-ink) !important; }
.to-side .to-field::placeholder { color: var(--to-muted); }
.to-side .to-field:focus { border-color: var(--to-accent); background: var(--to-canvas); }
.to-side .to-do { display: flex; align-items: center; gap: 6px; padding: 0 12px 0 9px; background: var(--to-hover); color: var(--to-ink); }
.to-side .to-do:is(:hover, :focus-visible) { background: color-mix(in srgb, var(--to-ink) 14%, var(--to-surface)); }
.to-side .to-do[aria-disabled=true] { opacity: 0.4; cursor: default; }
@media (max-width: 700px) { .to-side { position: absolute; inset: 0 0 0 auto; z-index: 3; box-shadow: 0 0 40px #0005; } .to-side[data-at=left] { inset: 0 auto 0 0; } }
.to-entry { display: block; width: 100%; padding: 7px 14px; border: 0; background: none; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; outline: none; }
.to-entry:is(:hover, :focus-visible) { background: var(--to-hover); }
.to-entry[aria-current=true] { background: var(--to-flyout); color: #fff; }

.to-foot { display: flex; position: absolute; right: 0; bottom: 0; z-index: 2; gap: 8px; padding: 8px 20px 12px 8px; max-width: 100%; pointer-events: none; }
.to-foot .to-bar { pointer-events: auto; }
.to-foot .to-b { min-width: 32px; height: 32px; font-variant-numeric: tabular-nums; }
.to-float { position: absolute; top: 0; right: 20px; z-index: 3; width: 340px; max-width: calc(100% - 28px); padding: 8px; border-radius: 8px; background: var(--to-flyout); color: #fff; color-scheme: dark; box-shadow: 0 18px 36px -14px #00000080; }
.to-toast { position: absolute; left: 50%; bottom: 56px; z-index: 5; translate: -50% 0; max-width: calc(100% - 24px); padding: 8px 14px; border-radius: 8px; background: var(--to-flyout); color: #fff; box-shadow: 0 18px 36px -14px #00000080; }

.to-page { position: absolute; overflow: clip; background: #fff; box-shadow: 0 1px 3px #0003, 0 6px 18px -6px #0003; }
.to-page canvas { position: absolute; inset: 0; }
.to-marks { position: absolute; top: 0; left: 0; transform-origin: 0 0; pointer-events: none; mix-blend-mode: multiply; }
.to-marks i { position: absolute; background: #b5d5ff; }
.to-found i { background: #ffe58a; }
.to-caret { position: absolute; width: 1.5px; margin-left: -0.75px; background: #000; transform-origin: 0 0; pointer-events: none; animation: to-blink 1s steps(1) 0.5s infinite; }
.to-caret-line { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; animation: to-blink 1s steps(1) 0.5s infinite; }
.to-caret-line line { stroke: #000; stroke-width: 1.5; }
.to-office[data-idle] :is(.to-caret, .to-caret-line) { visibility: hidden; }
@keyframes to-blink { 50% { opacity: 0; } }

.to-others, .to-others > div { position: absolute; inset: 0; pointer-events: none; }
.to-others { z-index: 1; }
.to-others > div > * { position: absolute; }
.to-others i { border: 2px dashed var(--of); border-radius: 4px; }
.to-others b { background: var(--of); opacity: 0.25; }
.to-others u { background: var(--of); }
.to-others path { fill: var(--of); stroke: #fff; stroke-width: 1.5; stroke-linejoin: round; }
.to-others span { max-width: 11rem; padding: 2px 8px; border-radius: 4px; overflow: hidden; background: var(--of); color: #fff; font-size: 12px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.to-others span[data-brief] { animation: to-gone 3s step-end forwards; }
@keyframes to-gone { to { visibility: hidden; } }
@media (forced-colors: active) { .to-b, .to-bar, .to-flyout, .to-item { border: 1px solid; } .to-office :is([aria-pressed=true], [aria-expanded=true], [aria-checked=true]) { outline: 2px solid Highlight; } }
@media print { .to-top, .to-foot, .to-side { display: none; } }
`;

const sheets = new WeakMap<Document, CSSStyleSheet>();

// Adds them, once, to the page or the shadow that the element is in. Some applications have styles of their own, which come after.
export function addStyles(element: Element, more?: string): void {
  const root = element.getRootNode() as Document | ShadowRoot, document = element.ownerDocument;
  const add = (sheet: CSSStyleSheet): void => { if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]; };
  let sheet = sheets.get(document);
  if (!sheet) sheets.set(document, (sheet = made(document, STYLES)));
  add(sheet);
  if (more === undefined) return;
  let others = own.get(document);
  if (!others) own.set(document, (others = new Map()));
  let other = others.get(more);
  if (!other) others.set(more, (other = made(document, more)));
  add(other);
}
const own = new WeakMap<Document, Map<string, CSSStyleSheet>>();

function made(document: Document, text: string): CSSStyleSheet {
  const sheet = new (document.defaultView ?? globalThis).CSSStyleSheet();
  sheet.replaceSync(text);
  return sheet;
}
