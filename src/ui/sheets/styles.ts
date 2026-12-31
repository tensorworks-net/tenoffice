// What only a workbook has: a bar with what is in the cell, the sheets below, and what is written over the canvas.
export const SHEET_STYLES = `
.to-sheet { display: grid; grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr); grid-column: 2; min-width: 0; min-height: 0; background: var(--to-surface); }
.to-room { position: relative; display: grid; min-width: 0; min-height: 0; }
.to-room > .to-view { grid-column: 1; grid-row: 1; overflow-anchor: none; background: #fff; }
.to-room > .to-float { right: 16px; }
.to-seen { position: sticky; inset: 0; overflow: hidden; }
.to-seen > canvas { position: absolute; top: 0; left: 0; }

.to-formula { display: flex; position: relative; z-index: 1; height: 31px; border: 1px solid var(--to-line); border-width: 1px 0; }
.to-name { position: relative; display: flex; flex: none; width: 132px; border-right: 1px solid var(--to-line); }
.to-name input { width: 100%; min-width: 0; padding: 0 4px 0 12px !important; border: 0; background: none; outline: none; text-overflow: ellipsis; }
.to-name input:focus { background: var(--to-canvas); }
.to-formula .to-b { min-width: 28px; height: 29px; padding: 0 5px; }
.to-bar-text { flex: 1; position: relative; min-width: 0; cursor: text; }
.to-bar-text > div { position: absolute; inset: 0 0 auto; min-height: 29px; max-height: 29px; padding: 5px 12px; overflow: hidden; line-height: 19px; white-space: pre-wrap; overflow-wrap: anywhere; }
.to-bar-text > div[data-open] { max-height: 162px; overflow: auto; background: var(--to-surface); box-shadow: 0 1px 0 var(--to-line), 0 12px 20px -12px #0006; }
@media (max-width: 700px) { .to-name { width: 84px; } .to-name .to-b { display: none; } }

.to-typed i { display: inline-block; width: 0; height: 1.15em; margin-bottom: -0.2em; box-shadow: 0 0 0 0.75px currentColor; animation: to-blink 1s steps(1) 0.5s infinite; }
.to-typed :is(span, mark) { color: var(--place, inherit); }
.to-office[data-theme=dark] .to-bar-text span { color: color-mix(in oklab, var(--place), #fff 45%); }
.to-typed mark { background: #b5d5ff; }
.to-office[data-theme=dark] .to-bar-text mark { background: #2f55a8; }
.to-office[data-idle] .to-typed i { visibility: hidden; }
.to-cell { position: absolute; display: flex; flex-direction: column; background: #fff; color: #000; outline: 2px solid var(--to-accent); outline-offset: -1px; box-shadow: 0 4px 14px -4px #0005; white-space: pre-wrap; overflow-wrap: anywhere; cursor: text; }
.to-cell[data-wrong] { outline-color: #d02c2c; }

.to-traces, .to-traces > svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.to-traces g { --of: #2c5bd6; }
.to-traces .wrong { --of: #d02c2c; }
.to-traces path { fill: none; stroke: var(--of); stroke-width: 1.5; }
.to-traces .frame { stroke-width: 1; }
.to-traces .head { fill: var(--of); stroke: none; }
.to-away { position: absolute; display: grid; justify-items: start; gap: 2px; }
.to-office .to-away > * { padding: 1px 7px; border: 0; border-radius: 4px; background: #2c5bd6; color: #fff; font: inherit; font-size: 12px; line-height: 18px; white-space: nowrap; pointer-events: auto; }
.to-office .to-away > button { cursor: pointer; }
.to-office .to-away > button:is(:hover, :focus-visible) { background: #1f45ab; outline: none; }

.to-typing { position: fixed; z-index: 20; min-width: 200px; max-width: min(420px, calc(100vw - 16px)); padding: 4px; border-radius: 6px; background: var(--to-flyout); color: #fff; box-shadow: 0 14px 28px -12px #0009; }
.to-typing .to-item { min-height: 28px; padding: 2px 8px; }
.to-typing p { margin: 0; padding: 4px 8px 6px; color: #ffffffc4; font-size: 12px; }
.to-typing code { font: inherit; color: #ffffffb0; }
.to-typing code b { font-weight: inherit; color: #fff; text-decoration: underline; text-underline-offset: 3px; }

.to-below { display: flex; align-items: center; gap: 8px; height: 44px; min-width: 0; padding: 0 8px; border-top: 1px solid var(--to-line); }
.to-below > .to-foot { position: static; flex: none; margin-left: auto; padding: 0; max-width: 70%; }
.to-below .to-bar { box-shadow: none; }
.to-tabs { display: flex; flex: 0 1 auto; min-width: 0; overflow-x: auto; scrollbar-width: none; overscroll-behavior: contain; touch-action: pan-x; }
.to-tab { padding: 0 14px; min-width: 44px; height: 32px; font-size: 13px; border-radius: 6px; }
.to-tab[data-color]::after { content: ''; position: absolute; left: 10px; right: 10px; bottom: 3px; height: 3px; border-radius: 2px; background: var(--color); }
.to-office .to-tab[aria-selected=true] { background: var(--to-flyout); color: #fff; }
.to-tab[data-moving] { z-index: 1; opacity: 0.85; }
.to-tab input { width: 100%; min-width: 40px; padding: 0; border: 0; background: none; outline: none; field-sizing: content; }
.to-add { min-width: 32px; height: 32px; border-radius: 6px; }

.to-checks { max-height: 210px; margin: 6px 0; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: #ffffff59 transparent; }
.to-checks label { display: flex; align-items: center; gap: 10px; min-height: 28px; padding: 0 8px; border-radius: 4px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.to-checks label:hover { background: #ffffff1a; }
.to-checks input { flex: none; width: 16px; height: 16px; accent-color: #fff; }
`;
