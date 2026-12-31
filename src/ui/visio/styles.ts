// How the desk, the paper on it and what floats over it look. The rest is in kit/styles.ts.
export const STYLES = `
/* The desk is as large as all of it, and the toolbars float over it. */
.to-charts > .to-main { grid-row: 1 / -1; grid-column: 1; }
.to-charts > .to-top { grid-row: 1; grid-column: 1; align-self: start; pointer-events: none; }
.to-charts .to-row { pointer-events: none; }
.to-charts .to-top .to-bar { pointer-events: auto; }
.to-charts .to-top .to-bar[data-pinned] { outline: 0; }

.to-chart > .to-bench { position: relative; overflow: clip; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.to-bench > canvas { position: absolute; top: 0; left: 0; pointer-events: none; }
.to-bench > .to-laser { width: 100%; height: 100%; filter: drop-shadow(0 0 4px #ef3b3bb3); }
.to-paper { position: absolute; top: 0; left: 0; background: #fff; box-shadow: 0 1px 3px #0003, 0 6px 18px -6px #0003; }
.to-grid { position: absolute; top: 0; left: 0; pointer-events: none; background-image: linear-gradient(to right, #7f8ea63d 1px, transparent 1px), linear-gradient(to bottom, #7f8ea63d 1px, transparent 1px); background-size: var(--step) var(--step); }
.to-rulers { position: absolute; inset: 0; overflow: clip; pointer-events: none; }
.to-rulers button { position: absolute; padding: 0; border: 0; appearance: none; pointer-events: auto; touch-action: none; }
.to-rulers .to-ruler { overflow: hidden; background: var(--to-surface); color: var(--to-muted); font: 10px/1 var(--to-font); }
.to-ruler[data-axis=horizontal] { left: var(--size); top: 0; width: calc(100% - var(--size)); height: var(--size); box-shadow: inset 0 -1px var(--to-line); cursor: ns-resize; }
.to-ruler[data-axis=vertical] { left: 0; top: var(--size); height: calc(100% - var(--size)); width: var(--size); box-shadow: inset -1px 0 var(--to-line); cursor: ew-resize; }
.to-ruler[data-axis=point] { left: 0; top: 0; width: var(--size); height: var(--size); cursor: crosshair; box-shadow: inset -1px -1px var(--to-line); }
.to-ruler svg { display: block; }
.to-ruler:focus-visible { outline: 2px solid var(--to-accent); outline-offset: -2px; }
.to-rulers .to-guide { height: 9px; cursor: move; color: var(--to-accent); background: transparent; outline: none; }
.to-guide:disabled { pointer-events: none; }
.to-guide[data-axis=horizontal] { cursor: ns-resize; }
.to-guide[data-axis=vertical] { cursor: ew-resize; }
.to-guide::before, .to-guide[data-axis=point]::after { content: ''; position: absolute; inset: 50% 0 auto; border-top: 1px dashed currentColor; }
.to-guide[data-axis=point] { height: 14px; }
.to-guide[data-axis=point]::before, .to-guide[data-axis=point]::after { border-top-style: solid; }
.to-guide[data-axis=point]::after { transform: rotate(90deg); }
.to-guide:is(:focus, :hover, [data-drag])::before, .to-guide[data-axis=point]:is(:focus, :hover, [data-drag])::after { border-top: 2px solid currentColor; }
.to-access-clip { position: absolute; inset: 0; overflow: clip; pointer-events: none; }
.to-said { position: absolute; top: 0; left: 0; transform-origin: 0 0; }
.to-bench > .to-caret-line { mix-blend-mode: difference; }
.to-bench > .to-caret-line line { stroke: #fff; }
.to-bench > .to-caret-line[data-turn] { animation-name: to-blink-again; }
@keyframes to-blink-again { 50% { opacity: 0; } }

.to-themes, .to-looks { padding: 6px; }
.to-choices { display: grid; grid-template-columns: repeat(4, 58px); gap: 6px; }
.to-choices + .to-choices { margin-top: 8px; padding-top: 8px; border-top: 1px solid #ffffff40; }
.to-themes > .to-tick { display: flex; align-items: center; gap: 8px; margin-top: 10px; padding: 0 2px; font-size: 13px; cursor: pointer; }
.to-looks { display: grid; grid-template-columns: repeat(7, 34px); gap: 5px; }
.to-theme { position: relative; display: grid; place-items: center; gap: 3px; padding: 5px; border: 1px solid #0003; border-radius: 5px; font-size: 14px; line-height: 1.2; cursor: pointer; }
.to-theme > b { font-weight: 500; }
.to-looks > .to-theme { height: 28px; padding: 0; border-width: 1.5px; font-size: 12px; }
.to-theme:is(:hover, :focus-visible, [aria-checked=true]) { outline: 2px solid #fff; outline-offset: 0; }
.to-strip { display: flex; width: 100%; height: 8px; border-radius: 2px; overflow: hidden; }
.to-strip > i { flex: 1; }

.to-begin { position: absolute; inset: 0; display: grid; place-content: center; margin: 0; padding: 0 24px; text-align: center; font-size: 14px; color: #6b7280; pointer-events: none; }
.to-using { display: flex; align-items: center; gap: 8px; position: absolute; left: 50%; bottom: 12px; z-index: 3; translate: -50% 0; width: max-content; max-width: calc(100% - 24px); padding: 3px 3px 3px 14px; border: 1px solid var(--to-line); border-radius: 99px; background: var(--to-surface); color: var(--to-ink); font-size: 14px; box-shadow: 0 10px 15px -3px #0000001a, 0 4px 6px -4px #0000001a; }
.to-using > small { font-size: 12px; color: var(--to-muted); }
.to-using > .to-b { min-width: 30px; height: 30px; padding: 0; border-radius: 99px; }

.to-pages { display: flex; position: relative; grid-column: 2; align-self: end; justify-self: start; z-index: 2; padding: 8px 8px 12px; max-width: calc(100% - 150px); pointer-events: none; }
.to-pages > .to-bar { flex: 0 1 auto; min-width: 0; pointer-events: auto; }
.to-pages .to-add { min-width: 32px; height: 32px; }
.to-tabs { display: flex; flex: 0 1 auto; min-width: 0; overflow-x: auto; scrollbar-width: none; overscroll-behavior: contain; touch-action: pan-x; border-radius: 7px 0 0 7px; }
.to-tab { padding: 0 12px; min-width: 44px; height: 32px; font-size: 13px; }
.to-tab[data-behind] { font-style: italic; }
.to-office .to-pages > .to-bar:not([data-single]) .to-tab[aria-selected=true] { background: var(--to-flyout); color: #fff; }
.to-tab[data-moving] { z-index: 1; opacity: 0.85; }
.to-tab input { width: 100%; min-width: 40px; padding: 0; border: 0; background: none; outline: none; field-sizing: content; }
.to-charts .to-foot { padding-right: 8px; }

.to-keys { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px 24px; padding: 0 6px 6px; }
.to-keys section > div:not(.to-heading) { display: flex; justify-content: space-between; gap: 12px; padding: 3px 8px; }
.to-keys kbd { font: inherit; color: #ffffffb8; white-space: nowrap; }

/* Ready shapes, to be put on the page. */
.to-stencils { display: flex; flex-direction: column; }
.to-stencils > .to-sought { position: sticky; top: 0; z-index: 1; padding: 0 10px 8px; background: var(--to-surface); }
.to-stencils .to-heading { padding: 12px 14px 4px; color: var(--to-muted); }
.to-stencil > button { display: flex; align-items: center; gap: 6px; width: 100%; height: 32px; padding: 0 14px 0 8px; border: 0; background: none; text-align: left; cursor: pointer; outline: none; }
.to-stencil > button:is(:hover, :focus-visible) { background: var(--to-hover); }
.to-stencil > button > svg { flex: none; }
.to-stencil > button[aria-expanded=true] > svg { rotate: 90deg; }
.to-masters { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); padding: 0 1px 6px; }
.to-masters > .to-master { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 7px 0 5px; border: 0; border-radius: 6px; background: none; font-size: 11px; line-height: 1.25; text-align: center; cursor: grab; outline: none; touch-action: pan-y; }
.to-otherwise { display: grid; gap: 8px; padding: 8px; max-height: min(420px, 60vh); overflow-y: auto; }
.to-otherwise > div { display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px; }
.to-other { padding: 3px; border: 0; border-radius: 5px; background: #fff; cursor: pointer; outline: none; }
.to-other > canvas { display: block; width: 42px; height: 30px; }
.to-other:is(:hover, :focus-visible) { box-shadow: 0 0 0 2px #fff; background: #dce6f5; }
.to-master > canvas { width: 56px; height: 40px; }
.to-master > span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
.to-master:is(:hover, :focus-visible) { background: var(--to-hover); }
.to-master[aria-pressed=true] { background: var(--to-flyout); color: #fff; }
[data-theme=dark] .to-master > canvas { background: #fff; border-radius: 4px; }
.to-nothing { padding: 4px 14px 14px; color: var(--to-muted); }

.to-data .to-form { padding: 2px 14px 12px; }
.to-named { display: flex; align-items: center; justify-content: space-between; gap: 4px; min-height: 24px; }
.to-side .to-named .to-b, .to-layer .to-b { flex: none; min-width: 28px; height: 28px; padding: 0; border-radius: 4px; }
.to-layer { display: flex; align-items: center; gap: 2px; height: 36px; padding: 0 8px 0 14px; }
.to-layer > :first-child { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.to-layer > label { display: flex; align-items: center; gap: 8px; cursor: pointer; }
.to-layer .to-b[data-off] { opacity: 0.3; background: none; color: inherit; }
.to-layer .to-b[aria-pressed=true] { background: none; color: inherit; }
.to-layer[data-off] > :first-child { color: var(--to-muted); }
.to-cell { display: grid; grid-template-columns: 112px minmax(0, 1fr); align-items: center; gap: 8px; padding: 0 10px 0 22px; font-size: 12px; }
.to-cell > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.to-cell > input { height: 24px; min-width: 0; padding: 0 5px; border: 0; border-radius: 4px; background: none; color: inherit; font: 12px/1 ui-monospace, monospace; outline: none; }
.to-cell > input:hover { background: var(--to-hover); }
.to-cell > input:focus { background: var(--to-canvas); box-shadow: 0 0 0 1px var(--to-accent); }
.to-cell > input[aria-invalid=true] { box-shadow: 0 0 0 1px #d33; }
.to-cell:not([data-own]) { color: var(--to-muted); }

/* What is beside the page begins below the toolbars, which go on over the desk. */
.to-charts .to-side { margin-top: var(--to-over, 0px); border-top: 1px solid var(--to-line); border-radius: 0 8px 0 0; }
.to-charts .to-side:not([data-at=left]) { border-radius: 8px 0 0; }
@media (min-width: 701px) { .to-charts:has(.to-side:not([data-at=left])) .to-foot { margin-right: 300px; } }
@media (max-width: 600px) { .to-charts:has(.to-using:not([hidden])) :is(.to-pages, .to-foot) { visibility: hidden; } }
@media print { .to-pages, .to-using { display: none; } }
`;
