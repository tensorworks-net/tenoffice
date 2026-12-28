// How the slide, the list of slides and the notes are laid out. The rest is in kit/styles.ts.
export const STYLES = `
.to-deck { grid-template: minmax(0, 1fr) auto / auto minmax(0, 1fr) auto; }
.to-desk { position: relative; display: grid; grid-template: minmax(0, 1fr) auto / minmax(0, 1fr); grid-column: 2; min-width: 0; min-height: 0; }
.to-stage { grid-column: 1; }
.to-bench { position: relative; min-width: 100%; min-height: 100%; overflow: clip; }
.to-bench > canvas { position: absolute; top: 0; left: 0; pointer-events: none; }
.to-bench > .to-caret-line { mix-blend-mode: difference; pointer-events: none; }
.to-bench > .to-caret-line line { stroke: #fff; }
.to-bench > .to-caret-line[data-turn] { animation-name: to-blink-again; }
@keyframes to-blink-again { 50% { opacity: 0; } }
.to-office .to-start { position: absolute; inset: 0; margin: auto; width: max-content; height: 40px; padding: 0 18px; border: 0; border-radius: 8px; background: var(--to-flyout); color: #fff; cursor: pointer; outline-offset: 2px; }

.to-below { display: flex; align-items: flex-end; min-height: 50px; border-top: 1px solid var(--to-line); background: var(--to-surface); }
.to-below .to-foot { position: static; flex: none; margin-left: auto; padding: 8px; }
.to-below .to-bar { box-shadow: none; }
.to-notes { flex: 1; align-self: stretch; min-width: 0; min-height: 50px; max-height: 32vh; padding: 15px 14px 10px; border: 0 !important; background: none; color: var(--to-ink); font: 13px/1.5 var(--to-font) !important; resize: none; outline: none; field-sizing: content; overflow: auto; }
.to-notes::placeholder { color: var(--to-muted); }

.to-slides { position: relative; grid-column: 1; width: 196px; border-right: 1px solid var(--to-line); background: var(--to-surface); overflow: hidden auto; overscroll-behavior: contain; scrollbar-width: thin; user-select: none; -webkit-user-select: none; }
.to-slides > div { position: relative; min-height: 100%; padding: 6px 6px 40px; outline: none; }
.to-thumb { display: flex; align-items: flex-start; gap: 8px; padding: 8px 8px 8px 0; border-radius: 6px; cursor: default; }
.to-thumb > i { flex: none; width: 22px; font-style: normal; font-size: 12px; line-height: 15px; text-align: right; color: var(--to-muted); font-variant-numeric: tabular-nums; }
.to-thumb > div { position: relative; flex: 1; min-width: 0; background: #fff; overflow: hidden; }
.to-thumb > div > canvas { position: absolute; inset: 0; }
.to-thumb > canvas { flex: 0 1 auto; min-width: 0; height: auto !important; margin-left: auto; }
@media (hover: hover) { .to-thumb:hover { background: var(--to-hover); } }
.to-thumb[aria-selected=true] { background: var(--to-flyout); }
/* Several selected ones that touch are one shape. */
.to-thumb[aria-selected=true]:has(+ [aria-selected=true]) { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
.to-thumb[aria-selected=true] + [aria-selected=true] { border-top-left-radius: 0; border-top-right-radius: 0; }
.to-thumb[aria-selected=true] > i { color: #fff; }
.to-thumb[data-hidden] > i { text-decoration: line-through; }
.to-thumb[data-hidden] canvas { opacity: 0.35; }
.to-section { display: flex; align-items: center; gap: 4px; width: 100%; height: 30px; padding: 0 8px 0 6px; border: 0; background: none; font-weight: 600; text-align: left; cursor: pointer; outline: none; border-radius: 6px; }
.to-section > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.to-section > small { font-size: 12px; font-weight: 400; color: var(--to-muted); }
.to-section > svg { flex: none; }
.to-section[aria-expanded=false] > svg { rotate: -90deg; }
.to-section:is(:hover, :focus-visible) { background: var(--to-hover); }
.to-drop { position: absolute; z-index: 1; left: 36px; right: 14px; height: 3px; margin-top: -1.5px; border-radius: 2px; background: var(--to-accent); pointer-events: none; }

.to-deck[data-narrow] { grid-template: minmax(0, 1fr) auto / auto minmax(0, 1fr) auto; }
.to-deck[data-narrow] .to-slides { grid-area: 2 / 1 / auto / -1; width: auto; height: 76px; border: 0; border-top: 1px solid var(--to-line); overflow: auto hidden; scrollbar-width: none; }
.to-deck[data-narrow] .to-slides > div { display: flex; min-height: 0; width: max-content; min-width: 100%; height: 100%; padding: 6px; }
.to-deck[data-narrow] .to-thumb { flex: none; padding: 5px; }
.to-deck[data-narrow] .to-thumb[aria-selected=true]:has(+ [aria-selected=true]) { border-radius: 6px 0 0 6px; }
.to-deck[data-narrow] .to-thumb[aria-selected=true] + [aria-selected=true] { border-radius: 0 6px 6px 0; }
.to-deck[data-narrow] .to-thumb[aria-selected=true] + [aria-selected=true]:has(+ [aria-selected=true]) { border-radius: 0; }
.to-deck[data-narrow] .to-thumb > i { display: none; }
.to-deck[data-narrow] .to-section { display: none; }
.to-deck[data-narrow] .to-drop { left: auto; right: auto; top: 8px; bottom: 8px; width: 3px; height: auto; margin: 0 0 0 -1.5px; }
.to-deck[data-narrow] .to-below { flex-wrap: wrap; }
.to-deck[data-narrow] .to-notes { flex-basis: 100%; }

.to-side .to-form label { color: var(--to-muted); }
.to-side .to-field { border-color: var(--to-line); background: var(--to-canvas); color: var(--to-ink) !important; }
.to-side .to-field:focus { border-color: var(--to-accent); background: var(--to-canvas); }
.to-side .to-do { display: flex; align-items: center; gap: 6px; padding: 0 12px 0 9px; background: var(--to-hover); color: var(--to-ink); }
.to-side .to-do:is(:hover, :focus-visible) { background: color-mix(in srgb, var(--to-ink) 14%, var(--to-surface)); }
.to-side .to-do[aria-disabled=true] { opacity: 0.4; cursor: default; }

.to-show { position: fixed; inset: 0; z-index: 2147483000; display: grid; place-items: center; width: 100%; height: 100%; background: #000; outline: none; cursor: none; touch-action: none; user-select: none; }
.to-show[data-awake] { cursor: default; }
.to-remote { position: absolute; left: 16px; bottom: 16px; display: flex; gap: 2px; padding: 4px; border-radius: 8px; background: rgb(30 32 36 / 0.82); color: #fff; visibility: hidden; }
.to-show[data-awake] > .to-remote { visibility: visible; }
.to-remote .to-b { color: inherit; }
.to-remote .to-b:hover { background: rgb(255 255 255 / 0.16); }
@media print { .to-slides, .to-below { display: none; } }
`;
