// <focus-reader>: a text read a few words at a time, like subtitles, at a chosen pace.
//
// Two views of the same reading. Sequence shows one frame at a time on a band between two rulers, as an e-ink
// reader would. Flow shows the whole text, as Spotify shows lyrics: the words ahead faint, the words read a step
// darker, the frame being read in ink and underlined, the text moving up a line at a time so the line being read
// stays at the same height (or, Highlight off, the whole text in ink and the underline alone marking the place).
// Both run on the same frames, timing, settings and controls.
//
// It reads its text from the page (the element `for` names, else a <template> inside it, else its own content)
// and shows it in a panel: the title on top, then the settings (speed, words per frame, size, alignment), the
// reading band between two rulers, and at the bottom what has been read, what is left and how long it takes at
// this pace. While it plays, the labels and controls fade out after a moment and come back on a move, a tap or
// a key; so do the figures and the progress bar unless Progress is on, and Flow's rulers then move out to the
// panel's edges, the text taking the room. The Settings button in the title's bar folds the settings away: they
// then stay away, paused or playing, until it brings them back. It sits in the page where it is (inline) and opens to a full-window panel (`open()`), a modal dialog:
// the page behind is inert, Escape closes it. On a phone it also asks for full screen and a landscape lock,
// which Android Chrome grants and Safari on iPhone does not: there the panel covers the window and works
// upright too, and a swipe up folds Safari's bars if they show (#syncBars).
//
// No dependency and no framework: colours, fonts and the texture come from CSS custom properties (see STYLE), and
// every word it shows or says from its labels (labels.ts), in English unless the page gives others.

import { fill, LABELS, mergeLabels, type Labels } from './labels.ts';
import { blocksFromElement, blocksFromText, frameAt, frames, join, orp, parse, schedule, type Doc, type Frame } from './text.ts';

export type Align = 'left' | 'center' | 'pivot';
export type Size = 's' | 'm' | 'l' | 'xl';
export type View = 'sequence' | 'flow';
/** what each view keeps of its own: Flow reads more words at a time, and faster */
type Pace = { wpm: number; words: number; size: Size };
/** Flow a paragraph at a time keeps a pace of its own too */
type PaceKey = View | 'paragraph';
const PACES: Record<PaceKey, Pace> = {
  sequence: { wpm: 150, words: 1, size: 'm' },
  flow: { wpm: 300, words: 6, size: 'm' },
  // a paragraph read whole, at an ordinary pace: 238 wpm is silent reading of non-fiction in English on average
  // (Brysbaert, 2019, across 190 studies), 250 on the speed's steps of 25
  paragraph: { wpm: 250, words: 6, size: 'm' },
};

const VIEWS: View[] = ['sequence', 'flow'];
/** Flow's text size, in px: a base plus a share of the panel's width (it wraps, so nothing has to fit a line) */
const FLOW_SIZE: Record<Size, [number, number]> = { s: [16, 0.012], m: [18, 0.018], l: [20, 0.026], xl: [22, 0.036] };
/** where the line being read rests in Flow, as a share of the window's height */
const FLOW_ANCHOR = 0.38;
/** …and a paragraph's middle, a little above the window's (its first line never above PARA_TOP) */
const FLOW_ANCHOR_PARA = 0.45;
const PARA_TOP = 0.08;
/** Flow's text is never so large that fewer lines than this show between the rulers (a phone on its side) */
const FLOW_LINES = 3.2;

const SIZES: Size[] = ['s', 'm', 'l', 'xl'];
/** text size as a share of the panel (its width, at least 560 px, or 1.6 × its height if that is smaller) */
const SIZE_FACTOR: Record<Size, number> = { s: 0.04, m: 0.055, l: 0.075, xl: 0.1 };
const SIZE_MAX = 160;
const ALIGNS: Align[] = ['left', 'center', 'pivot'];
const ALIGN_LABEL: Record<Align, 'alignLeft' | 'alignCenter' | 'alignPivot'> = { left: 'alignLeft', center: 'alignCenter', pivot: 'alignPivot' };
/** where the eye rests on the band, as a share of its width */
const MARKER: Record<Align, number> = { left: 0.12, center: 0.5, pivot: 0.35 };
const WPM_MIN = 100;
const WPM_MAX = 800;
const WPM_STEP = 25;
const WORDS_MAX = 6;
/** how long the labels stay after the last move while it plays, ms */
const QUIET_AFTER = 2000;
/** …and right after Play, at once: the fade (0.35 s) is the only delay */
const QUIET_AFTER_PLAY = 0;
/** settings kept in this browser; the version changes when the defaults do, so a new default is seen */
const STORE = 'focus-reader.v4';
/** how far a scroll or a swipe goes for one frame, px */
const SCROLL_STEP = 32;
/** how fast a glide slows down, each millisecond (a phone's own scroll is close to 0.998) */
const GLIDE_DECAY = 0.997;
/** a wheel's notch as a glide's speed: px of the notch to px/ms, so a notch of 100 px glides about 120 px */
const WHEEL_GLIDE = 0.0036;
/** the most one scroll event moves, px: a single huge delta never jumps a paragraph */
const WHEEL_MAX = 160;
/** the fastest a glide goes, px/ms, however many notches or however hard a flick */
const GLIDE_MAX = 2.5;
/** a large step counts as a wheel's notch only if no other came within this long, ms: a stream is a hand */
const NOTCH_GAP = 80;
/** Flow's text, scrolled while paused, eases towards where the scroll points, at most this far a screen frame, px */
const EASE_MAX = 40;

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const coarse = () => matchMedia('(pointer: coarse)').matches;

const STYLE = `
:host {
  /* everything it draws with, to set from the page */
  --fr-paper: Canvas;
  --fr-ink: CanvasText;
  --fr-muted: color-mix(in srgb, CanvasText 62%, Canvas);
  --fr-faint: color-mix(in srgb, CanvasText 38%, Canvas);
  --fr-rule: color-mix(in srgb, CanvasText 22%, Canvas);
  /* Flow's words ahead: fainter than faint, so the words read (muted) stand apart in both themes */
  --fr-ahead: color-mix(in srgb, var(--fr-faint) 70%, var(--fr-paper));
  --fr-accent: LinkText;
  --fr-accent-text: var(--fr-accent);
  --fr-on-ink: var(--fr-paper);
  --fr-font-text: system-ui, sans-serif;
  --fr-font-label: ui-monospace, monospace;
  --fr-font-figure: var(--fr-font-text);
  --fr-texture: none;
  --fr-texture-opacity: 0.3;
  --fr-texture-size: 240px;
  --fr-pad: clamp(16px, 3cqmin, 40px);
  color-scheme: light dark;
  display: block;
  position: relative;
  min-height: 320px;
}
:host([modal]:not([open])) { display: none; }
* { box-sizing: border-box; }
button { font: inherit; color: inherit; letter-spacing: inherit; text-transform: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer; }
.vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

dialog {
  position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none;
  margin: 0; padding: 0; border: 0; background: var(--fr-paper); color: var(--fr-ink); overflow: hidden;
}
dialog::backdrop { background: var(--fr-paper); }
.slot { position: absolute; inset: 0; }

.fr {
  container-type: size;
  position: relative; isolation: isolate;
  width: 100%; height: 100%;
  display: grid; grid-template-rows: auto minmax(0, 1fr) auto;
  background: var(--fr-paper); color: var(--fr-ink);
  font-family: var(--fr-font-label);
  -webkit-tap-highlight-color: transparent;
  overflow: hidden;
}
dialog .fr {
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
}
/* the texture once open: in place, the page's own covers it */
dialog .fr::after {
  content: ''; position: absolute; inset: 0; z-index: 3; pointer-events: none;
  background-image: var(--fr-texture); background-size: var(--fr-texture-size); opacity: var(--fr-texture-opacity);
}
.label {
  font-family: var(--fr-font-label); font-size: 11px; line-height: 1.3; letter-spacing: 0.04em;
  text-transform: uppercase; color: var(--fr-muted);
}
.fade { transition: opacity 0.35s ease; }
.quiet .fade { opacity: 0; pointer-events: none; }
.quiet { cursor: none; }

/* top: the name and the title, then the settings */
/* top and bottom lie over the middle, on paper: Flow's window grows under them while it plays (.wide) */
.top, .bottom { position: relative; z-index: 1; background: var(--fr-paper); transition: opacity 0.35s ease; }
.top { padding: var(--fr-pad) var(--fr-pad) 0; display: grid; gap: 10px; }
.bar { display: flex; align-items: center; gap: 16px; min-width: 0; }
.name { display: flex; align-items: center; gap: 8px; color: var(--fr-ink); flex: none; }
.name::before { content: ''; width: 8px; height: 8px; background: var(--fr-accent); }
/* name="": no label at all, cell included (the Feed's loop has its own badge there) */
.name:empty { display: none; }
.title { flex: 1; min-width: 0; text-align: right; color: var(--fr-ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.door, .cog { flex: none; padding: 6px 10px; border: 1px solid var(--fr-ink); color: var(--fr-ink); }
/* Settings: a gear and the word (the gear alone on a small panel) */
.cog { display: inline-flex; align-items: center; gap: 6px; margin-right: -8px; }
/* drawn, not the character (U+2699): that one comes from another font on each system, at another height in
   each, and as an emoji on some */
.cog .gear { flex: none; width: 13px; height: 13px; }
.no-settings .settings { display: none; }
/* …and in Flow the line under the title too: the window's own ruler comes right after */
.no-settings[data-view='flow'] .top .rule { display: none; }
.door:hover, .cog:hover, .step:hover, .play:hover, .align:hover { color: var(--fr-accent-text); }
.rule { height: 1px; background: var(--fr-ink); }
.settings { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; }
.setting { display: flex; align-items: center; gap: 6px; }
.setting + .setting::before { content: '/'; color: var(--fr-faint); margin-right: 8px; }
.step {
  width: 24px; height: 24px; border: 1px solid var(--fr-rule); color: var(--fr-ink);
  display: inline-grid; place-items: center; font-size: 13px; line-height: 1;
}
.step:disabled { color: var(--fr-faint); cursor: default; }
.value { color: var(--fr-ink); min-width: 4ch; text-align: center; }
.align { color: var(--fr-ink); padding: 4px 0; text-decoration: underline; text-decoration-color: var(--fr-rule); text-underline-offset: 4px; }

/* the band: two rulers, the marker where the eye rests, the words between them */
/* the band sits at the same height whatever shows under it: a row of its own between two shares of the room left,
   the one under it larger, and what shows under it never takes more than its row */
.middle {
  position: relative; display: grid; grid-template-rows: minmax(0, 1fr) auto minmax(0, 1.4fr);
  padding: 0 var(--fr-pad); min-height: 0;
}
.band { grid-row: 2; position: relative; outline: none; touch-action: manipulation; user-select: none; -webkit-user-select: none; }
.below { grid-row: 3; min-height: 0; overflow: hidden; display: grid; align-content: start; gap: 10px; padding-top: 14px; }
/* open, or once used on the page, a drag on the band goes back or on instead of scrolling the page */
dialog .band, .engaged .band, dialog .flow, .engaged .flow { touch-action: none; }
/* open on a phone: nothing in the panel scrolls, so Safari never brings its bars back */
dialog, dialog .fr { overscroll-behavior: none; touch-action: none; }
dialog button, dialog .seek { touch-action: manipulation; }
/* …unless its bars were showing when it opened (Safari on iPhone, which has no full screen for a page): then a
   swipe up is left to scroll the page behind, the only thing that folds them, and it locks once they are gone */
dialog.bars, dialog.bars .fr { overscroll-behavior: auto; touch-action: pan-y; }
dialog.bars .band, dialog.bars .flow { touch-action: pan-y; }
.bars-keys { display: none; }
dialog.bars .touch-keys { display: none; }
dialog.bars .bars-keys { display: inline; }
/* the window's height with the browser's bars folded, to tell whether they show (#barsShowing) */
.lvh { position: fixed; top: 0; left: 0; width: 0; height: 100lvh; visibility: hidden; pointer-events: none; }
.band:focus-visible .stage { outline: 1px dotted var(--fr-ink); outline-offset: -1px; }
.playing .band:focus-visible .stage { outline: none; }
.ruler {
  position: relative; height: 12px;
  background:
    linear-gradient(var(--fr-ink), var(--fr-ink)) 0 var(--y) / 100% 1px no-repeat border-box,
    repeating-linear-gradient(90deg, var(--fr-ink) 0 1px, transparent 1px 80px) 0 var(--y) / calc(100% - 6px) 9px no-repeat border-box,
    repeating-linear-gradient(90deg, var(--fr-faint) 0 1px, transparent 1px 16px) 0 var(--y) / calc(100% - 6px) 5px no-repeat border-box;
  /* the end caps; the ticks start under the left one and stop short of the right one, so no two lines touch */
  border-left: 1px solid var(--fr-ink); border-right: 1px solid var(--fr-ink);
}
.ruler.up { --y: 100%; }
.ruler.down { --y: 0; }
.mark { position: absolute; left: var(--marker); width: 1px; height: 100%; background: var(--fr-ink); top: 0; }
.mark::after { content: ''; position: absolute; left: -4px; width: 9px; height: 9px; background: var(--fr-accent); }
.ruler.up .mark::after { top: -12px; }
.ruler.down .mark::after { bottom: -12px; }
.stage { position: relative; height: calc(var(--size) * 1.7); overflow: hidden; }
.chunk, .ghost {
  position: absolute; left: 0; top: 50%; white-space: nowrap;
  font-family: var(--fr-font-text); font-size: var(--fs, var(--size)); line-height: 1; font-weight: 450;
  transform: translate(var(--x, 0px), -50%);
  color: var(--fr-ink);
}
.chunk.heading { color: var(--fr-accent-text); }
.pivot { color: var(--fr-accent-text); }
.ghost { color: var(--fr-faint); opacity: 0; }
.ghost.on { animation: ghost 0.18s ease-out forwards; }
@keyframes ghost { from { opacity: 0.4; } to { opacity: 0; } }

.context {
  margin: 0; max-width: 46rem;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden;
  font-family: var(--fr-font-text); font-size: 14px; line-height: 1.45; color: var(--fr-muted);
  justify-self: start;
}
.context mark { background: none; color: var(--fr-ink); text-decoration: underline; text-decoration-color: var(--fr-accent); text-underline-offset: 3px; text-decoration-thickness: 2px; }
.playing .context { visibility: hidden; }

/* bottom: rate, read, left; progress; the state and the keys */
.bottom { padding: 0 var(--fr-pad) var(--fr-pad); display: grid; gap: 10px; }
.stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.stat { display: grid; gap: 2px; }
.figure { font-family: var(--fr-font-figure); font-size: 30px; line-height: 1; color: var(--fr-ink); white-space: nowrap; }
.unit { font-family: var(--fr-font-label); font-size: 10px; letter-spacing: 0.04em; text-transform: uppercase; color: var(--fr-muted); margin-left: 4px; }
.progress-head { display: flex; justify-content: space-between; }
.progress { position: relative; height: 12px; border: 1px solid var(--fr-ink); }
.fill {
  position: absolute; left: 2px; top: 2px; bottom: 2px; width: 0;
  background: repeating-linear-gradient(90deg, var(--fr-accent) 0 6px, transparent 6px 8px);
}
.seek { position: absolute; inset: -8px 0; width: 100%; height: calc(100% + 16px); margin: 0; opacity: 0; cursor: pointer; }
.seek:focus-visible + .fill { outline: 1px solid var(--fr-accent-text); outline-offset: 4px; }
.foot { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.play {
  display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px;
  border: 1px solid var(--fr-ink); color: var(--fr-ink);
}
.play::before { content: ''; width: 7px; height: 7px; border: 1px solid currentColor; }
.playing .play { background: var(--fr-ink); color: var(--fr-on-ink); }
.playing .play::before { background: var(--fr-accent); border-color: var(--fr-accent); }
.playing .play:hover { color: var(--fr-on-ink); }
/* Progress off (the default): the figures and the bar fade with the labels while it plays */
.no-progress .figure, .no-progress .progress { transition: opacity 0.35s ease; }
.no-progress.quiet .figure, .no-progress.quiet .progress { opacity: 0; pointer-events: none; }
.keys { color: var(--fr-muted); }
.keys b { font-weight: inherit; color: var(--fr-ink); }
.touch-keys { display: none; }
[data-view='flow'] .seq-only, .fr:not([data-view='flow']) .flow-only { display: none; }
@media (pointer: coarse) { .desk-keys { display: none; } .touch-keys { display: inline; } }

/* small panels: fewer words around the band */
@container (max-width: 560px) {
  .cog { padding: 6px 8px; }
  .cog .word { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .figure { font-size: 22px; }
  .stats { gap: 8px; }
  .keys { display: none; }
  .settings { gap: 6px 10px; }
  .setting + .setting::before { margin-right: 4px; }
}
@container (max-height: 420px) {
  .top { gap: 6px; }
  .bottom { gap: 6px; }
  .figure { font-size: 20px; }
  .context { -webkit-line-clamp: 2; }
  .below { padding-top: 8px; }
}
/* a phone on its side: the figures without their labels (still read out), Flow's window up to its rulers */
@container (max-height: 360px) {
  .stat .label, .progress-head { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .flow { padding: 4px 0; }
}
/* Flow: the whole text between the rulers, moving up a line at a time */
.flow { display: none; min-height: 0; outline: none; touch-action: manipulation; user-select: none; -webkit-user-select: none; padding: 16px 0; }
[data-view='flow'] .band, [data-view='flow'] .below, [data-view='flow'] .align-setting { display: none; }
/* Underline and Highlight are Flow's own settings */
.fr:not([data-view='flow']) .underline-setting, .fr:not([data-view='flow']) .highlight-setting { display: none; }
.no-underline .text .under { display: none; }
/* Flow a paragraph at a time: the paragraph in ink, no underline, and the pace line where the marker was */
.para .text .under, .para .underline-setting, .para .window .mark { display: none; }
/* a paragraph moves further than a line: a little longer */
.para .flow { --move: 0.6s; }
.text .pace { position: absolute; left: -26px; width: 3px; background: var(--fr-rule); pointer-events: none; }
.text .pace > span { position: absolute; inset: 0; background: var(--fr-accent); transform-origin: 50% 0; transform: scaleY(0); }
/* out of the middle's rows, so its rulers can move: while it plays with Progress off, up to the panel's edges,
   over the room the settings and the figures leave (--grow-*: how far, measured in #layout); back on a pause.
   The text moves with the same curve (.text), so the line being read glides to its new place. */
[data-view='flow'] .flow {
  display: grid; grid-template-rows: auto minmax(0, 1fr) auto;
  position: absolute; left: var(--fr-pad); right: var(--fr-pad); top: 0; bottom: 0;
  transition: top var(--move, 0.35s) cubic-bezier(0.65, 0, 0.35, 1), bottom var(--move, 0.35s) cubic-bezier(0.65, 0, 0.35, 1);
}
.wide .flow { top: calc(-1 * var(--grow-top, 0px)); bottom: calc(-1 * var(--grow-bottom, 0px)); }
/* …and a move brings the labels back over the text, on their paper, without moving it */
.wide.quiet .top, .wide.quiet .bottom { opacity: 0; pointer-events: none; }
.wide .top::after, .wide .bottom::before {
  content: ''; position: absolute; left: 0; right: 0; height: 28px; pointer-events: none;
  --clear: color-mix(in srgb, var(--fr-paper) 0%, transparent);
}
.wide .top::after { top: 100%; background: linear-gradient(var(--fr-paper), var(--clear)); }
.wide .bottom::before { bottom: 100%; background: linear-gradient(var(--clear), var(--fr-paper)); }
.flow:focus-visible .window { outline: 1px dotted var(--fr-ink); outline-offset: -1px; }
.playing .flow:focus-visible .window { outline: none; }
/* on a touch screen the reading area takes the focus when it opens, not from a keyboard: no ring */
@media (pointer: coarse) {
  .band:focus-visible .stage, .flow:focus-visible .window { outline: none; }
}
.window { position: relative; overflow: hidden; }
.window .mark { left: var(--marker); width: 9px; height: 9px; margin-left: -28px; background: var(--fr-accent); transition: top var(--move, 0.35s) cubic-bezier(0.65, 0, 0.35, 1); }
.window .mark::after { display: none; }
.text {
  position: absolute; left: var(--marker); right: 8px; top: 0; max-width: 24em;
  font-family: var(--fr-font-text); font-weight: 600; font-size: var(--flow-size); line-height: 1.22;
  transition: transform var(--move, 0.35s) cubic-bezier(0.65, 0, 0.35, 1);
}
.text.instant { transition: none; }
.text p { margin: 0 0 0.75em; }
.text .w { color: var(--fr-ahead); transition: color 0.15s ease; }
.text .w.read { color: var(--fr-muted); }
.text .w.now { color: var(--fr-ink); }
/* the frame's underline: one bar per line, from its first word to its last, spaces included */
.text .under { position: absolute; height: 0.1em; background: var(--fr-accent); pointer-events: none; }
.text .h .w.read, .text .h .w.now { color: var(--fr-accent-text); }
/* Highlight off: the whole text in the colour of the words being read; the underline alone marks the place */
.no-highlight .text .w { color: var(--fr-ink); }
.no-highlight .text .h .w { color: var(--fr-accent-text); }

@media (prefers-reduced-motion: reduce) {
  .text, .text .w, [data-view='flow'] .flow, .window .mark { transition: none; }
  .fade, .top, .bottom, .no-progress .figure, .no-progress .progress { transition: none; }
  .ghost.on { animation: none; }
}
`;

// Every word in it comes from the labels (#applyLabels): `data-l` for the text, `data-l-label` for aria-label.
const HTML = `
<div class="slot"><div class="fr" part="panel">
  <div class="top">
    <div class="bar">
      <span class="label name fade" data-name></span>
      <span class="label title fade" data-title></span>
      <button type="button" class="label cog fade" data-act="settings" aria-expanded="true" aria-controls="fr-settings"><svg class="gear" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor"><circle cx="8" cy="8" r="6.25" stroke-width="2.5" stroke-dasharray="2.454" stroke-dashoffset="1.227"/><circle cx="8" cy="8" r="4" stroke-width="2"/></svg><span class="word" data-l="settings"></span></button>
      <button type="button" class="label door fade" data-door></button>
    </div>
    <div class="rule fade"></div>
    <div class="settings label fade" id="fr-settings" role="group" data-l-label="settings">
      <span class="setting"><span data-l="view"></span>
        <button type="button" class="align" data-act="view"></button></span>
      <span class="setting"><span id="l-wpm" data-l="speed"></span>
        <button type="button" class="step" data-act="wpm-" data-l-label="slower">−</button>
        <span class="value" data-wpm aria-labelledby="l-wpm"></span>
        <button type="button" class="step" data-act="wpm+" data-l-label="faster">+</button></span>
      <span class="setting"><span data-l="words"></span>
        <button type="button" class="step" data-act="words-" data-l-label="fewerWords">−</button>
        <span class="value" data-words></span>
        <button type="button" class="step" data-act="words+" data-l-label="moreWords">+</button></span>
      <span class="setting"><span data-l="size"></span>
        <button type="button" class="step" data-act="size-" data-l-label="smaller">−</button>
        <span class="value" data-size></span>
        <button type="button" class="step" data-act="size+" data-l-label="larger">+</button></span>
      <span class="setting align-setting"><span data-l="align"></span>
        <button type="button" class="align" data-act="align"></button></span>
      <span class="setting underline-setting"><span data-l="underline"></span>
        <button type="button" class="align" data-act="underline" data-l-label="underlineLabel"></button></span>
      <span class="setting highlight-setting"><span data-l="highlight"></span>
        <button type="button" class="align" data-act="highlight" data-l-label="highlightLabel"></button></span>
      <span class="setting"><span data-l="progress"></span>
        <button type="button" class="align" data-act="progress" data-l-label="progressLabel"></button></span>
    </div>
  </div>
  <div class="middle">
    <div class="band" data-band tabindex="0" role="group" aria-roledescription="reader" data-l-label="band">
      <div class="ruler up" aria-hidden="true"><span class="mark"></span></div>
      <div class="stage" aria-hidden="true"><span class="ghost" data-ghost></span><span class="chunk" data-chunk></span></div>
      <div class="ruler down" aria-hidden="true"><span class="mark"></span></div>
    </div>
    <div class="below">
      <p class="context" data-context></p>
    </div>
    <div class="flow" data-flow tabindex="0" role="group" aria-roledescription="reader" data-l-label="flowArea">
      <div class="ruler up" aria-hidden="true"></div>
      <div class="window" aria-hidden="true"><span class="mark"></span><div class="text" data-text></div></div>
      <div class="ruler down" aria-hidden="true"></div>
    </div>
  </div>
  <div class="bottom">
    <div class="stats">
      <div class="stat"><span class="label fade" data-l="rate"></span><span class="figure"><span data-rate></span><span class="unit" data-l="wpm"></span></span></div>
      <div class="stat"><span class="label fade" data-l="read"></span><span class="figure"><span data-read></span><span class="unit" data-total></span></span></div>
      <div class="stat"><span class="label fade" data-l="remaining"></span><span class="figure"><span data-left></span><span class="unit" data-left-unit></span></span></div>
    </div>
    <div class="progress-head label fade"><span data-l="progress"></span><span data-pct></span></div>
    <div class="progress"><input class="seek" type="range" min="0" step="1" data-seek data-l-label="position" /><span class="fill"></span></div>
    <div class="foot fade">
      <button type="button" class="label play" data-act="play" aria-pressed="false"><span data-state></span></button>
      <span class="label keys"><span class="desk-keys" data-keys></span><span class="touch-keys" data-l="touchKeys"></span><span class="bars-keys" data-l="barsHint"></span></span>
    </div>
  </div>
  <p class="vh" aria-live="polite" data-live></p>
</div></div>
<dialog data-dialog></dialog>
<span class="lvh" data-lvh aria-hidden="true"></span>
`;

interface Settings {
  wpm: number;
  words: number;
  size: Size;
  align: Align;
  view: View;
  /** Flow: the frame being read underlined, or only in ink */
  underline: boolean;
  /** Flow: the words ahead faint and the words read a step darker, or the whole text in ink */
  highlight: boolean;
  /** Flow: a whole paragraph at a time, past six words */
  para: boolean;
  /** the figures and the progress bar stay while it plays, or fade with the labels (and Flow's window grows) */
  progress: boolean;
  /** the settings show under the title, or are folded away behind the Settings button */
  settings: boolean;
}

/**
 * `<focus-reader heading="A title" for="article-body" wpm="300" words="2" size="m" align="left">`
 * - `for`: id of the element whose text it reads; without it, a <template> inside it, else its own content.
 * - `heading`: the title shown at the top. `name`: the label before it (default "Focus reader").
 * - `wpm`, `words` (1–6), `size` (s, m, l, xl), `align` (left, center, pivot): where it starts.
 * - `underline="off"`, `highlight="off"`: Flow without the frame's underline, or with the whole text in ink;
 *   `on`, the default, writes over `defaults`.
 * - `progress="on"`: the figures and the progress bar stay while it plays; without it they fade with the labels,
 *   and Flow's window grows over their room.
 * - `settings="off"`: the settings folded away behind the Settings button.
 * - `modal`: shown only once opened, for a page that opens it from a button of its own.
 * - `persist`: remember the settings in this browser.
 * - `labels`: the words it shows and says, as JSON (or the `labels` property), over the English defaults.
 * - `defaults`: where each view starts, as JSON (see #defaults), under the attributes above.
 * - `open` reflects whether the full-window panel is open. Methods: open(), close(), play(), pause(), toggle(),
 *   reload(). Events: `focusreaderopen`, `focusreaderclose`, `focusreaderview`.
 */
export class FocusReader extends HTMLElement {
  static observedAttributes = ['heading', 'name', 'for', 'view', 'labels', 'lang'];

  #root: ShadowRoot;
  /** the words it shows and says: the defaults, under the `labels` attribute, under the property */
  #l: Labels = LABELS;
  #ownLabels: unknown = null;
  /** numbers and plurals in the reader's language */
  #fmt = new Intl.NumberFormat('en');
  #plural = new Intl.PluralRules('en');
  #q = <T extends Element = HTMLElement>(s: string) => this.#root.querySelector<T>(s)!;
  #fr: HTMLElement;
  #slot: HTMLElement;
  #dialog: HTMLDialogElement;
  #band: HTMLElement;
  #flow: HTMLElement;
  #text: HTMLElement;
  /** Flow's words, one span each, built when Flow first shows a text */
  #wordEls: HTMLElement[] = [];
  /** Flow's state on screen: words marked read, the frame marked now, the line it rests on */
  #flowRead = 0;
  #flowNow: [number, number] = [0, 0];
  #flowTop = -1;
  /** Flow: where the text stands (y), the line being read's own place, and how far a free scroll moved it from there */
  #flowY = 0;
  #flowBase = 0;
  #free = 0;
  #flowFrame = -1;
  /** the glide after a flick or a wheel's notch: its speed in px/ms, and whether it runs */
  #glideV = 0;
  /** when the last scroll event came, to tell a wheel's notch from a stream */
  #lastWheel = -Infinity;
  /** Flow, paused: where a scroll has sent the text, which it eases towards a screen frame at a time */
  #easeTo: number | null = null;
  #easeRaf = 0;
  /** Flow, paused: the frame a scroll has reached, which the reading place follows (#follow) */
  #scrollTarget: number | null = null;
  #followRaf = 0;
  #gliding = false;
  #stage: HTMLElement;
  #chunk: HTMLElement;
  #ghost: HTMLElement;
  #context: HTMLElement;
  #middle: HTMLElement;
  #seek: HTMLInputElement;
  #live: HTMLElement;

  #doc: Doc = { blocks: [], words: [] };
  #frames: Frame[] = [];
  #ms: number[] = [];
  #after: number[] = [];
  #i = 0;
  #s: Settings = { ...PACES.sequence, align: 'left', view: 'sequence', underline: true, highlight: true, para: false, progress: false, settings: true };
  /** each view's own pace, the one shown included (kept in step by #set) */
  #paces: Record<PaceKey, Pace> = { sequence: { ...PACES.sequence }, flow: { ...PACES.flow }, paragraph: { ...PACES.paragraph } };
  /** how long the frame on screen has shown, ms, before the last pause: Play goes on from there */
  #elapsed = 0;
  /** when the frame on screen started showing, or showing again */
  #shownAt = 0;
  /** the pace line's fill, while a paragraph shows */
  #paceAnim?: Animation;
  /** the size shown: the one chosen, or smaller if the words per frame need it */
  #effSize: Size = 'm';
  /** text size in px for the size shown */
  #px = 32;
  /** 90th percentile width of a frame at 100 px, per words per frame and font */
  #widths = new Map<string, number>();
  #playing = false;
  /** it has played since the text was loaded */
  #started = false;
  #done = false;
  #timer = 0;
  #quietTimer = 0;
  #lastFocus: Element | null = null;
  /** used last on the page: keys and scrolls go to it */
  #engaged = false;
  /** scroll not yet turned into frames, px */
  #wheel = 0;
  /** a touch drag on the band */
  #drag: { x: number; y: number; lx: number; ly: number; moved: boolean; t: number; v: number } | null = null;
  #fullscreen = false;
  /**
   * Open with the browser's bars showing and no full screen to ask for: swipes are left to the page until the
   * bars fold. Where the page stood when it opened, the room added under it to scroll, and whether it gave up.
   */
  #bars = false;
  #pageY = 0;
  #spacer: HTMLElement | null = null;
  #barsGaveUp = false;
  /** Flow's window is grown (playing, Progress off); how far up and down it grows, and its own padding, px */
  #wide = false;
  #grow: [number, number] = [0, 0];
  #flowPad = 0;
  #ro?: ResizeObserver;

  constructor() {
    super();
    this.#root = this.attachShadow({ mode: 'open' });
    this.#root.innerHTML = `<style>${STYLE}</style>${HTML}`;
    this.#fr = this.#q('.fr');
    this.#slot = this.#q('.slot');
    this.#dialog = this.#q<HTMLDialogElement>('[data-dialog]');
    this.#band = this.#q('[data-band]');
    this.#flow = this.#q('[data-flow]');
    this.#text = this.#q('[data-text]');
    this.#stage = this.#q('.stage');
    this.#chunk = this.#q('[data-chunk]');
    this.#ghost = this.#q('[data-ghost]');
    this.#context = this.#q('[data-context]');
    this.#middle = this.#q('.middle');
    this.#seek = this.#q<HTMLInputElement>('[data-seek]');
    this.#live = this.#q('[data-live]');
  }

  connectedCallback() {
    const a = (n: string) => this.getAttribute(n);
    const s = this.#s;
    // `defaults` first, each view's pace from a site's settings; the attributes after it, for this reader
    this.#defaults();
    // wpm, words and size set the pace of the view it starts in; the other keeps its own
    if (VIEWS.includes(a('view') as View)) s.view = a('view') as View;
    if (ALIGNS.includes(a('align') as Align)) s.align = a('align') as Align;
    if (a('underline') === 'off') s.underline = false;
    else if (a('underline') === 'on') s.underline = true;
    if (a('highlight') === 'off') s.highlight = false;
    else if (a('highlight') === 'on') s.highlight = true;
    if (a('progress') === 'on') s.progress = true;
    else if (a('progress') === 'off') s.progress = false;
    if (a('settings') === 'off') s.settings = false;
    else if (a('settings') === 'on') s.settings = true;
    // words="paragraph", starting in Flow: a paragraph at a time, which has a pace of its own; a number goes back
    // to frames, over a site's defaults
    const words = a('words');
    if (s.view === 'flow' && words === 'paragraph') s.para = true;
    else if (s.view === 'flow' && Number(words)) s.para = false;
    const pace = this.#paces[this.#paceKey()];
    pace.wpm = clampWpm(Number(a('wpm')) || pace.wpm);
    if (!this.#byBlock()) pace.words = clampWords(Number(words) || pace.words);
    if (SIZES.includes(a('size') as Size)) pace.size = a('size') as Size;
    if (this.hasAttribute('persist')) this.#restore();
    Object.assign(s, this.#paces[this.#paceKey()]);
    // the view reads back as an attribute, for the page to show which one is on
    if (this.getAttribute('view') !== s.view) this.setAttribute('view', s.view);

    this.#readLabels();
    this.#applyLabels();
    this.#labels();
    this.#load();
    this.#wire();
    this.#ro = new ResizeObserver(() => this.#layout());
    this.#ro.observe(this.#fr);
    document.fonts?.ready.then(() => {
      this.#widths.clear();
      this.#layout();
    });
    document.addEventListener('keydown', this.#onKey);
    document.addEventListener('pointerdown', this.#onPointerDown, true);
    this.#layout();
  }

  disconnectedCallback() {
    this.#stop();
    clearTimeout(this.#quietTimer);
    this.#ro?.disconnect();
    document.removeEventListener('keydown', this.#onKey);
    document.removeEventListener('pointerdown', this.#onPointerDown, true);
    if (this.#dialog.open) this.close();
  }

  attributeChangedCallback(name: string) {
    if (!this.isConnected) return;
    if (name === 'view') {
      const v = this.getAttribute('view') as View;
      if (VIEWS.includes(v) && v !== this.#s.view) this.#set({ view: v }, this.#t('viewSaid', { view: this.#l[v] }));
      return;
    }
    if (name === 'for') {
      this.#load();
      this.#layout();
    } else if (name === 'labels' || name === 'lang') {
      this.#relabel();
      // the language cuts the words of a text written without spaces
      if (name === 'lang') this.reload();
    } else this.#labels();
  }

  // ——— public API

  /**
   * The words it shows and says. Set it to an object with the ones to change, over the defaults and the
   * `labels` attribute (the same, as JSON); `null` goes back to those.
   */
  get labels(): Labels {
    return this.#l;
  }
  set labels(v: Partial<Labels> | null) {
    this.#ownLabels = v;
    this.#relabel();
  }

  get playing() {
    return this.#playing;
  }
  get isOpen() {
    return this.#dialog.open;
  }

  /** Reads the text again (after the page changed what `for` points to). */
  reload() {
    this.#load(true);
    this.#layout();
  }

  open() {
    if (this.#dialog.open) return;
    this.#lastFocus = deepActive();
    this.setAttribute('open', '');
    this.#dialog.setAttribute('aria-label', this.#title() || this.#l.name);
    this.#dialog.append(this.#fr);
    this.#dialog.showModal();
    document.documentElement.style.setProperty('overflow', 'hidden');
    // On a phone: full screen, then landscape. Android Chrome grants both after a tap; Safari on iPhone has
    // neither for a page (its full screen is for video only), so the panel just covers the window there.
    // The panel itself goes full screen (a <dialog> cannot), so it stays above the dialog in the top layer.
    if (coarse() && document.fullscreenEnabled && this.#fr.requestFullscreen && !document.fullscreenElement) {
      this.#fr
        .requestFullscreen({ navigationUI: 'hide' })
        .then(() => {
          this.#fullscreen = true;
          const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
          return o?.lock?.('landscape');
        })
        .catch(() => {});
    }
    this.#pageY = window.scrollY;
    this.#barsGaveUp = false;
    this.#syncBars();
    window.addEventListener('resize', this.#syncBars);
    window.visualViewport?.addEventListener('resize', this.#syncBars);
    window.addEventListener('scroll', this.#syncBars, { passive: true });
    this.#engage(true);
    this.#labels();
    this.#layout();
    this.#target().focus({ focusVisible: false } as FocusOptions);
    this.#wake();
    this.dispatchEvent(new CustomEvent('focusreaderopen', { bubbles: true }));
  }

  close() {
    if (!this.#dialog.open) return;
    this.pause();
    if (this.#fullscreen) {
      this.#fullscreen = false;
      try {
        screen.orientation?.unlock();
      } catch {
        /* not locked */
      }
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }
    this.#slot.append(this.#fr);
    this.#dialog.close();
    this.removeAttribute('open');
    document.documentElement.style.removeProperty('overflow');
    window.removeEventListener('resize', this.#syncBars);
    window.visualViewport?.removeEventListener('resize', this.#syncBars);
    window.removeEventListener('scroll', this.#syncBars);
    this.#bars = false;
    this.#dialog.classList.remove('bars');
    // the page back where it was before a swipe scrolled it to fold the bars
    if (this.#spacer || this.#barsGaveUp || window.scrollY !== this.#pageY) {
      this.#spacer?.remove();
      this.#spacer = null;
      window.scrollTo(0, this.#pageY);
    }
    this.#labels();
    this.#layout();
    (this.#lastFocus as HTMLElement | null)?.focus?.();
    this.dispatchEvent(new CustomEvent('focusreaderclose', { bubbles: true }));
  }

  /**
   * Whether the browser's bars take room they could give back: on a touch screen with no full screen for a page
   * (Safari on iPhone), the window is shorter than it is with the bars folded.
   */
  #barsShowing() {
    if (!coarse() || (document.fullscreenEnabled && !!this.#fr.requestFullscreen)) return false;
    const large = this.#q('[data-lvh]').offsetHeight;
    return large > 0 && large - window.innerHeight > 24;
  }

  /**
   * Open, the bars showing: no script can fold them, only a scroll of the page by hand. So the page behind is
   * left to scroll, with room under it if it has none, and a swipe up on the panel scrolls it; once the bars
   * are gone the panel locks as it does otherwise, and nothing brings them back. Back to it if they come back
   * (a tap at the top of the screen). If the page has scrolled a good way and they still show, it gives up.
   */
  #syncBars = () => {
    if (!this.#dialog.open) return;
    if (this.#bars && Math.abs(window.scrollY - this.#pageY) > 400) this.#barsGaveUp = true;
    const on = !this.#barsGaveUp && this.#barsShowing();
    if (on === this.#bars) return;
    this.#bars = on;
    this.#dialog.classList.toggle('bars', on);
    const root = document.documentElement;
    if (!on) return void root.style.setProperty('overflow', 'hidden');
    root.style.removeProperty('overflow');
    if (!this.#spacer && root.scrollHeight - window.innerHeight - window.scrollY < 480) {
      this.#spacer = document.createElement('div');
      this.#spacer.setAttribute('aria-hidden', 'true');
      this.#spacer.style.height = '480px';
      document.body.append(this.#spacer);
    }
  };

  play() {
    if (this.#playing || !this.#frames.length) return;
    if (this.#done) {
      this.#done = false;
      this.#i = 0;
      this.#restartFrame();
    }
    this.#playing = true;
    this.#started = true;
    this.#fr.classList.add('playing');
    this.#say(this.#t('playing', { wpm: this.#n(this.#s.wpm) }));
    this.#widen();
    this.#show(false);
    this.#schedule();
    this.#wake(QUIET_AFTER_PLAY);
  }

  pause() {
    if (!this.#playing) return;
    this.#elapsed = Math.min(this.#ms[this.#i] ?? 0, this.#shownFor());
    this.#playing = false;
    this.#stop();
    this.#fr.classList.remove('playing');
    const f = this.#frames[this.#i];
    this.#say(this.#t('paused', { word: this.#n(f ? f.end : 0), total: this.#n(this.#doc.words.length) }));
    this.#widen();
    this.#show(false);
    this.#wake();
  }

  toggle() {
    if (this.#playing) this.pause();
    else this.play();
  }

  // ——— text

  /** Reads the text; `keep` keeps the place (same text, other font), else it starts from the top. */
  #load(keep = false) {
    const id = this.getAttribute('for');
    const src = id ? document.getElementById(id) : null;
    let blocks;
    if (src instanceof HTMLTemplateElement) blocks = blocksFromElement(src.content);
    else if (src) blocks = blocksFromElement(src);
    else {
      const t = this.querySelector('template');
      blocks = t ? blocksFromElement(t.content) : this.children.length ? blocksFromElement(this) : blocksFromText(this.textContent ?? '');
    }
    const word = keep ? (this.#frames[this.#i]?.start ?? 0) : 0;
    this.#doc = parse(blocks, this.#lang());
    this.#wordEls = [];
    this.#text.textContent = '';
    if (!keep) {
      this.#started = false;
      this.#done = false;
    }
    this.#widths.clear();
    this.#reframe(word);
    this.#seek.max = String(Math.max(0, this.#doc.words.length - 1));
  }

  /** Frames for the current words per frame, keeping the place: the frame that holds word `word`. */
  #reframe(word: number) {
    this.#frames = frames(this.#doc, this.#s.words, this.#byBlock());
    this.#restartFrame();
    this.#i = this.#frames.length ? frameAt(this.#frames, word) : 0;
    this.#retime();
  }

  #retime() {
    const { ms, after } = schedule(this.#frames, this.#doc.words.length, this.#s.wpm);
    this.#ms = ms;
    this.#after = after;
  }

  #title() {
    return this.getAttribute('heading') ?? '';
  }

  #labels() {
    this.#q('[data-name]').textContent = this.getAttribute('name') ?? this.#l.name;
    this.#q('[data-title]').textContent = this.#title();
    const door = this.#q('[data-door]');
    const open = this.#dialog.open;
    door.textContent = open ? this.#l.close : this.#l.fullScreen;
    door.setAttribute('aria-label', open ? this.#l.closeLabel : this.#l.fullScreenLabel);
  }

  /**
   * The `defaults` attribute, as JSON: where each view starts, as a site sets it for all its readers (the Astro
   * integration writes it). `{ view, progress, settings, sequence: { wpm, words, size, align }, flow: { wpm, words, size, underline, highlight },
   * paragraph: { wpm, size } }`, every part optional; anything else is ignored. Flow's `words` can be "paragraph":
   * it then opens a paragraph at a time.
   */
  #defaults() {
    const attr = this.getAttribute('defaults');
    if (!attr) return;
    let d: Record<string, unknown>;
    try {
      d = JSON.parse(attr);
    } catch {
      console.warn('<focus-reader>: the defaults attribute is not JSON; it is ignored.');
      return;
    }
    if (!d || typeof d !== 'object') return;
    const s = this.#s;
    if (VIEWS.includes(d.view as View)) s.view = d.view as View;
    if (typeof d.progress === 'boolean') s.progress = d.progress;
    if (typeof d.settings === 'boolean') s.settings = d.settings;
    for (const key of [...VIEWS, 'paragraph'] as PaceKey[]) {
      const p = d[key] as Partial<Pace & { align: Align; underline: boolean; highlight: boolean }> | undefined;
      if (!p || typeof p !== 'object') continue;
      const pace = this.#paces[key];
      if (typeof p.wpm === 'number') pace.wpm = clampWpm(p.wpm);
      if (typeof p.words === 'number' && key !== 'paragraph') pace.words = clampWords(p.words);
      // Flow opens a paragraph at a time
      if (key === 'flow' && (p.words as unknown) === 'paragraph') s.para = true;
      if (SIZES.includes(p.size as Size)) pace.size = p.size as Size;
      if (key === 'sequence' && ALIGNS.includes(p.align as Align)) s.align = p.align as Align;
      if (key === 'flow' && typeof p.underline === 'boolean') s.underline = p.underline;
      if (key === 'flow' && typeof p.highlight === 'boolean') s.highlight = p.highlight;
    }
  }

  // ——— words

  /** The language it reads in: its own `lang`, or the nearest one above it, else English. */
  #lang() {
    return this.closest('[lang]')?.getAttribute('lang') || document.documentElement.lang || 'en';
  }

  /** The labels from the attribute and the property, over the defaults; numbers and plurals in its language. */
  #readLabels() {
    let given: unknown = null;
    const attr = this.getAttribute('labels');
    if (attr) {
      try {
        given = JSON.parse(attr);
      } catch {
        console.warn('<focus-reader>: the labels attribute is not JSON; the defaults stay.');
      }
    }
    this.#l = mergeLabels(this.#ownLabels, mergeLabels(given));
    const lang = this.#lang();
    try {
      this.#fmt = new Intl.NumberFormat(lang);
      this.#plural = new Intl.PluralRules(lang);
    } catch {
      this.#fmt = new Intl.NumberFormat('en');
      this.#plural = new Intl.PluralRules('en');
    }
  }

  /** The panel's fixed words, from the labels: `data-l` the text, `data-l-label` the aria-label. */
  #applyLabels() {
    const l = this.#l as unknown as Record<string, string>;
    for (const el of this.#root.querySelectorAll<HTMLElement>('[data-l]')) el.textContent = l[el.dataset.l!];
    for (const el of this.#root.querySelectorAll<HTMLElement>('[data-l-label]')) el.setAttribute('aria-label', l[el.dataset.lLabel!]);
    // the keys: each in bold, what it does as plain text after it, in one run (a span per word shapes it apart)
    const k = (key: string, what: string) => `<b>${esc(l[key])}</b> ${what}`;
    this.#q('[data-keys]').innerHTML = [
      k('keySpace', esc(l.keyPlay)),
      k('keyArrows', esc(l.keyFrame)),
      k('keyScroll', `<span class="seq-only">${esc(l.keyScrollSequence)}</span><span class="flow-only">${esc(l.keyScrollFlow)}</span>`),
      k('keyUpDown', esc(l.keySpeed)),
      k('keyEscape', esc(l.keyClose)),
    ].join(' · ');
  }

  /** New labels or a new language: every word again. */
  #relabel() {
    this.#readLabels();
    if (!this.isConnected) return;
    this.#applyLabels();
    this.#labels();
    this.#layout();
  }

  /** A label, its `{values}` filled in. */
  #t(key: Exclude<keyof Labels, 'wordsPerFrame' | 'wordsAtATime'>, vars?: Record<string, string | number>) {
    return fill(this.#l[key], vars);
  }

  /** One of a pair of labels, by the plural rules of its language. */
  #count(key: 'wordsPerFrame' | 'wordsAtATime', n: number) {
    const [one, other] = this.#l[key];
    return fill(this.#plural.select(n) === 'one' ? one : other, { n: this.#n(n) });
  }

  #n(n: number) {
    return this.#fmt.format(n);
  }

  // ——— playing

  /** The next frame, once this one has had its time (what it had before a pause counts). */
  #schedule() {
    this.#stop();
    if (!this.#playing) return;
    this.#shownAt = performance.now();
    this.#timer = window.setTimeout(() => {
      this.#restartFrame();
      if (this.#i >= this.#frames.length - 1) {
        this.#playing = false;
        this.#done = true;
        this.#fr.classList.remove('playing');
        this.#say(this.#l.end);
        this.#widen();
        this.#show(false);
        this.#wake();
        return;
      }
      this.#i++;
      this.#show(true);
      this.#schedule();
    }, Math.max(0, this.#ms[this.#i] - this.#elapsed));
  }

  #stop() {
    clearTimeout(this.#timer);
    this.#timer = 0;
  }

  /** Moves to the frame holding word `w`, and keeps playing from there if it was. */
  #go(w: number) {
    this.#done = false;
    this.#started = true;
    this.#i = frameAt(this.#frames, Math.max(0, Math.min(w, this.#doc.words.length - 1)));
    this.#restartFrame();
    this.#show(false);
    if (this.#playing) this.#schedule();
  }

  /** `n` frames back or on (a scroll, a swipe), and keeps playing from there if it was. */
  #step(n: number) {
    if (!this.#frames.length) return;
    this.#done = false;
    this.#started = true;
    this.#i = Math.max(0, Math.min(this.#frames.length - 1, this.#i + n));
    this.#restartFrame();
    this.#show(false);
    if (this.#playing) this.#schedule();
  }

  // ——— drawing

  /** The panel changed size, or a setting did: fit the text, place the marker, draw. */
  #layout() {
    const w = this.#fr.clientWidth;
    const h = this.#fr.clientHeight;
    if (!w || !h) return;
    this.#fr.dataset.view = this.#s.view;
    this.#fr.classList.toggle('no-underline', !this.#s.underline);
    this.#fr.classList.toggle('para', this.#byBlock());
    this.#fr.classList.toggle('no-highlight', !this.#s.highlight);
    this.#fr.classList.toggle('no-progress', !this.#s.progress);
    this.#fr.classList.toggle('no-settings', !this.#s.settings);
    this.#fit();
    this.#fr.style.setProperty('--marker', `${MARKER[this.#s.view === 'flow' ? 'left' : this.#s.align] * 100}%`);
    if (this.#s.view === 'flow') {
      const [base, share] = FLOW_SIZE[this.#s.size];
      const cs = getComputedStyle(this.#text);
      const leading = parseFloat(cs.lineHeight) / parseFloat(cs.fontSize) || 1.22;
      // how far the window grows while it plays with Progress off: each ruler to the panel's edge, less its padding
      const top = this.#q('.top');
      const pad = parseFloat(getComputedStyle(top).paddingTop) || 0;
      this.#flowPad = parseFloat(getComputedStyle(this.#flow).paddingTop) || 0;
      this.#grow = [top.offsetHeight, this.#q('.bottom').offsetHeight].map((h) => Math.max(0, h - pad + this.#flowPad)) as [number, number];
      this.#flow.style.setProperty('--grow-top', `${this.#grow[0]}px`);
      this.#flow.style.setProperty('--grow-bottom', `${this.#grow[1]}px`);
      // the size from the window as it is paused, so it is the same playing
      const fit = Math.floor(this.#windowHeight(false) / (leading * FLOW_LINES));
      this.#fr.style.setProperty('--flow-size', `${Math.max(12, Math.min(Math.round(base + share * w), fit))}px`);
      this.#flowTop = -1;
    } else this.#fitContext();
    this.#widen();
    this.#show(false);
  }

  /** Flow's window grows while it plays with Progress off, and comes back on a pause or at the end. */
  #widen() {
    const wide = this.#s.view === 'flow' && this.#playing && !this.#s.progress;
    if (wide === this.#wide) return;
    this.#wide = wide;
    this.#fr.classList.toggle('wide', wide);
  }

  /**
   * The height of Flow's window, once it has finished growing or coming back: computed, as measuring it on the
   * way (a transition) gives where it is, not where it goes.
   */
  #windowHeight(wide = this.#wide) {
    const rulers = 2 * (this.#flow.querySelector<HTMLElement>('.ruler')?.offsetHeight ?? 12);
    const h = this.#middle.clientHeight - 2 * this.#flowPad - rulers;
    return Math.max(0, wide ? h + this.#grow[0] + this.#grow[1] : h);
  }


  /**
   * The sentence under the band shows whole lines only: as many as its row holds, up to the CSS's own clamp, or
   * none at all rather than letters cut in half.
   */
  #fitContext() {
    const c = this.#context;
    c.style.removeProperty('-webkit-line-clamp');
    c.style.removeProperty('display');
    const below = c.parentElement!;
    const cs = getComputedStyle(c);
    const room = below.clientHeight - parseFloat(getComputedStyle(below).paddingTop);
    const most = parseInt(cs.webkitLineClamp, 10) || 4;
    const lh = parseFloat(cs.lineHeight);
    // the last line's leading under its letters can be cut: no letter is
    const leading = (lh - parseFloat(cs.fontSize)) / 2;
    const lines = Math.min(most, Math.floor((room + leading) / lh));
    if (lines < 1) c.style.display = 'none';
    else if (lines < most) c.style.setProperty('-webkit-line-clamp', String(lines));
  }

  #sizePx(size: Size) {
    const w = this.#fr.clientWidth;
    const h = this.#fr.clientHeight;
    // an upright phone is narrow but tall: it reads as a 560 px panel, and the fit (#fit) steps down if needed
    const px = Math.round(SIZE_FACTOR[size] * Math.min(Math.max(w, 560), h * 1.6));
    // and the band (1.7 × the size, plus its rulers) never grows over the settings above it
    const room = Math.floor((this.#middle.clientHeight - 32) / 1.7);
    return Math.max(12, Math.min(SIZE_MAX, px, room));
  }

  /** Width the words can take on the band, from where they start. */
  #room() {
    const w = this.#stage.clientWidth;
    return this.#s.align === 'left' ? w * (1 - MARKER.left) - 8 : w - 16;
  }

  /** The width of most frames (90 %) for `n` words per frame, at 100 px. */
  #width(n: number) {
    const cs = getComputedStyle(this.#chunk);
    const font = `${cs.fontWeight} 100px ${cs.fontFamily}`;
    const key = `${n}|${font}`;
    let v = this.#widths.get(key);
    if (v === undefined) {
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.font = font;
      const ws = frames(this.#doc, n)
        .map((f) => ctx.measureText(f.text).width)
        .sort((a, b) => a - b);
      v = ws.length ? ws[Math.floor(ws.length * 0.9)] : 0;
      this.#widths.set(key, v);
    }
    return v;
  }

  #fits(n: number, size: Size) {
    return (this.#width(n) * this.#sizePx(size)) / 100 <= this.#room();
  }

  /** Words per frame and size depend on each other: keep the words, step the size down until most frames fit. */
  #fit() {
    let i = SIZES.indexOf(this.#s.size);
    // Flow wraps its lines: any number of words fits at any size
    while (this.#s.view === 'sequence' && i > 0 && !this.#fits(this.#s.words, SIZES[i])) i--;
    this.#px = this.#sizePx(SIZES[i]);
    this.#fr.style.setProperty('--size', `${this.#px}px`);
    this.#effSize = SIZES[i];
    this.#controls();
  }

  #show(advance: boolean) {
    if (this.#s.view === 'flow') {
      this.#showFlow();
      this.#stats();
      return;
    }
    const f = this.#frames[this.#i];
    const chunk = this.#chunk;
    if (advance && !reducedMotion() && chunk.textContent) {
      // the frame before fades out where it stood, as on an e-ink screen
      this.#ghost.innerHTML = chunk.innerHTML;
      this.#ghost.style.cssText = chunk.style.cssText;
      this.#ghost.classList.remove('on');
      void this.#ghost.offsetWidth;
      this.#ghost.classList.add('on');
    } else this.#ghost.classList.remove('on');
    if (!f) {
      chunk.textContent = '';
      this.#stats();
      return;
    }
    chunk.classList.toggle('heading', f.heading);
    const align = this.#s.align;
    if (align === 'pivot') {
      // one word: its recognition point; several: the letter about a third of the way in
      // (a word with a dash stuck to it counts as several)
      const one = f.end - f.start === 1 && !f.text.includes(' ');
      const at = one ? orp(f.text) : snapLetter(f.text, Math.round(f.text.length * 0.3));
      chunk.innerHTML = `${esc(f.text.slice(0, at))}<span class="pivot">${esc(f.text[at] ?? '')}</span>${esc(f.text.slice(at + 1))}`;
    } else chunk.textContent = f.text;

    // fit this frame: one longer than most steps its own size down
    chunk.style.removeProperty('--fs');
    const room = this.#room();
    const width = chunk.offsetWidth;
    let fs = this.#px;
    if (width > room) {
      fs = Math.floor((this.#px * room) / width);
      chunk.style.setProperty('--fs', `${fs}px`);
    }
    const stageW = this.#stage.clientWidth;
    const marker = MARKER[align] * stageW;
    const real = chunk.offsetWidth;
    let x = marker;
    if (align === 'center') x = marker - real / 2;
    else if (align === 'pivot') {
      const p = chunk.querySelector<HTMLElement>('.pivot');
      x = marker - (p ? p.offsetLeft + p.offsetWidth / 2 : 0);
      x = Math.max(8, Math.min(x, stageW - real - 8));
    }
    chunk.style.setProperty('--x', `${Math.round(x)}px`);
    // on the sentence itself: a custom property on the panel would restyle everything in it, every frame
    this.#context.style.marginLeft = align === 'left' ? `${Math.round(marker)}px` : '0px';
    this.#stats();
    if (!this.#playing) this.#showContext();
  }

  /** Whose pace is on: the view's, or Flow's a paragraph at a time. */
  #paceKey(view = this.#s.view, para = this.#s.para): PaceKey {
    return view === 'flow' && para ? 'paragraph' : view;
  }

  #byBlock() {
    return this.#s.view === 'flow' && this.#s.para;
  }

  /** How far down the window the line being read rests. */
  #anchor() {
    return Math.round(this.#windowHeight() * (this.#byBlock() ? FLOW_ANCHOR_PARA : FLOW_ANCHOR));
  }

  /** A new frame on screen (or the same one from the top): no time shown yet, from now. */
  #restartFrame() {
    this.#elapsed = 0;
    this.#shownAt = performance.now();
  }

  /**
   * Where the text stands (y) for frame `i` to rest on the anchor: its first line's middle on it, or, a paragraph
   * at a time, the paragraph's middle, with its first line kept below PARA_TOP of the window.
   */
  #baseFor(i: number) {
    const f = this.#frames[i];
    const first = this.#wordEls[f.start];
    const anchor = this.#anchor();
    if (!this.#byBlock()) return Math.round(anchor - first.offsetTop - first.offsetHeight / 2);
    const last = this.#wordEls[f.end - 1];
    const top = first.offsetTop;
    const y = anchor - (top + (last.offsetTop + last.offsetHeight - top) / 2);
    return Math.round(Math.max(y, this.#windowHeight() * PARA_TOP - top));
  }

  /** How long the frame on screen has shown so far, ms. */
  #shownFor() {
    return this.#elapsed + (this.#playing && this.#timer ? performance.now() - this.#shownAt : 0);
  }

  /** The element that takes the focus for the view shown. */
  #target() {
    return this.#s.view === 'flow' ? this.#flow : this.#band;
  }

  /** Flow's text: one paragraph per block, one span per word, built once per text. */
  #buildFlow() {
    const { blocks, words } = this.#doc;
    const out = document.createDocumentFragment();
    const els: HTMLElement[] = [];
    let p: HTMLElement | null = null;
    let block = -1;
    words.forEach((w, i) => {
      if (w.block !== block) {
        block = w.block;
        p = document.createElement('p');
        if (blocks[block].kind === 'heading') p.className = 'h';
        out.append(p);
      } else if (w.space) p!.append(' ');
      const span = document.createElement('span');
      span.className = 'w';
      span.dataset.i = String(i);
      span.textContent = w.text;
      p!.append(span);
      els.push(span);
    });
    this.#text.textContent = '';
    this.#text.append(out);
    this.#wordEls = els;
    this.#flowRead = 0;
    this.#flowNow = [0, 0];
    this.#flowTop = -1;
  }

  /** Marks what has been read and the frame being read, and moves the text so its line rests on the anchor. */
  #showFlow() {
    if (!this.#wordEls.length && this.#doc.words.length) this.#buildFlow();
    const els = this.#wordEls;
    const f = this.#frames[this.#i];
    if (!f) return;
    this.#markFlow();

    const first = els[f.start];
    const anchor = this.#anchor();
    const top = first.offsetTop;
    // reading on (the frame next to the one before, either way) always moves smoothly, however far: a paragraph
    // is often more than three lines; a jump (a new text, a resize, a seek far away) moves at once
    const next = Math.abs(this.#i - this.#flowFrame) <= 1;
    // a free scroll (paused) holds until the frame changes or it plays again
    if (this.#i !== this.#flowFrame || this.#playing) {
      this.#free = 0;
      this.#stopEase();
    }
    this.#flowFrame = this.#i;
    const far = this.#flowTop < 0 || (!next && Math.abs(top - this.#flowTop) > first.offsetHeight * 3);
    this.#flowTop = top;
    this.#flowBase = this.#baseFor(this.#i);
    // the marker follows the anchor as the window grows, and jumps with the text
    const mark = this.#q('.window .mark');
    mark.style.transition = far ? 'none' : '';
    mark.style.top = `${anchor - 4}px`;
    this.#flowAt(far);
    this.#paceLine();
  }

  /**
   * A paragraph at a time: a line in the margin along the paragraph, filling down in the accent as its time
   * goes, so the pace shows without cutting the text. It stops with a pause and goes on from there.
   */
  #paceLine() {
    this.#paceAnim?.cancel();
    this.#paceAnim = undefined;
    this.#text.querySelector('.pace')?.remove();
    const f = this.#frames[this.#i];
    if (!this.#byBlock() || !f || this.#done) return;
    const first = this.#wordEls[f.start];
    const last = this.#wordEls[f.end - 1];
    const line = document.createElement('span');
    line.className = 'pace';
    const fill = document.createElement('span');
    line.append(fill);
    Object.assign(line.style, { top: `${first.offsetTop}px`, height: `${last.offsetTop + last.offsetHeight - first.offsetTop}px` });
    this.#text.append(line);
    if (!this.#started) return;
    const ms = this.#ms[this.#i] ?? 0;
    this.#paceAnim = fill.animate([{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], { duration: Math.max(1, ms), fill: 'forwards', easing: 'linear' });
    this.#paceAnim.currentTime = Math.min(ms, this.#shownFor());
    if (!this.#playing) this.#paceAnim.pause();
  }

  /** Flow's words: read, being read (the frame), or ahead; only the ones whose state changed are touched. */
  #markFlow() {
    const els = this.#wordEls;
    const f = this.#frames[this.#i];
    if (!f || !els.length) return;
    const read = this.#done ? els.length : this.#started ? f.start : 0;
    const now: [number, number] = this.#done ? [0, 0] : [f.start, f.end];
    // only the words whose state changed
    const [a, b] = this.#flowNow;
    for (let k = a; k < b; k++) els[k]?.classList.remove('now');
    if (read > this.#flowRead) for (let k = this.#flowRead; k < read; k++) els[k].classList.add('read');
    else for (let k = read; k < this.#flowRead; k++) els[k].classList.remove('read');
    for (let k = now[0]; k < now[1]; k++) els[k].classList.add('now');
    this.#flowRead = read;
    this.#flowNow = now;
    this.#underline();
  }

  /**
   * The frame's underline, drawn as bars rather than each word's own: one per line the frame covers, running
   * through the spaces between its words, cut where the line breaks. Measured from a range over the frame.
   */
  #underline() {
    const [a, b] = this.#flowNow;
    const lines: { left: number; right: number; bottom: number }[] = [];
    if (b > a) {
      const range = document.createRange();
      range.setStartBefore(this.#wordEls[a]);
      range.setEndAfter(this.#wordEls[b - 1]);
      const box = this.#text.getBoundingClientRect();
      // the rects are on screen, the bars in the text's own px: a scaled panel (a loop in a feed) differs
      const k = box.width / (this.#text.offsetWidth || box.width) || 1;
      for (const rc of Array.from(range.getClientRects())) {
        if (!rc.width) continue;
        const left = (rc.left - box.left) / k;
        const right = (rc.right - box.left) / k;
        const bottom = Math.round((rc.bottom - box.top) / k);
        const line = lines.find((l) => Math.abs(l.bottom - bottom) < 4);
        if (line) {
          line.left = Math.min(line.left, left);
          line.right = Math.max(line.right, right);
        } else lines.push({ left, right, bottom });
      }
    }
    for (const bar of this.#text.querySelectorAll('.under')) bar.remove();
    for (const l of lines) {
      const bar = document.createElement('span');
      bar.className = 'under';
      // just under the words' descenders, where an underline sits
      Object.assign(bar.style, { left: `${l.left}px`, width: `${l.right - l.left}px`, top: `calc(${l.bottom}px - 0.06em)` });
      this.#text.append(bar);
    }
  }

  /** Puts Flow's text where the line being read and the free scroll say. */
  #flowAt(instant: boolean, at?: number) {
    const y = Math.round(at ?? this.#flowBase + this.#free);
    if (y === this.#flowY && !instant) return;
    this.#text.classList.toggle('instant', instant);
    this.#flowY = y;
    // a transform on the text itself, not a custom property, which every one of its words would inherit and be
    // restyled for, on every scroll event
    this.#text.style.transform = `translateY(${y}px)`;
  }

  /**
   * Paused, Flow scrolls freely, at the pace of the hand, from the first line resting on the anchor to the last,
   * and the reading place follows: the frame on the line at the anchor becomes the one being read, so Play goes
   * on from there. Returns false when it does not apply (Sequence, or playing), for the scroll to go a frame back
   * or on instead.
   */
  #scrollBy(dy: number) {
    if (this.#s.view !== 'flow' || this.#playing || !this.#wordEls.length) return false;
    const anchor = this.#anchor();
    const y = Math.max(anchor - this.#text.offsetHeight, Math.min(anchor, this.#flowY + dy));
    this.#flowAt(true, y);
    // the reading place heads for the frame under the anchor, a frame at a time (#follow)
    this.#scrollTarget = frameAt(this.#frames, this.#wordAt(anchor - y));
    // the reading place moves at the next screen frame, never within the event: a step taken here and another
    // in the frame's own callback would both happen before one paint, and the frame between would never show
    this.#free = this.#flowY - this.#flowBase;
    if (!this.#followRaf) this.#followRaf = requestAnimationFrame(this.#follow);
    return true;
  }

  /**
   * The reading place catches up with a scroll: one frame each screen frame (more only when it falls far behind),
   * so every frame between is the one being read in turn, however far a single scroll event moved the text.
   * The text stays where the hand put it; only the frame it is measured from changes.
   */
  #follow = () => {
    this.#followRaf = 0;
    const target = this.#scrollTarget;
    if (target === null || this.#playing || this.#s.view !== 'flow') return;
    if (target !== this.#i) {
      const gap = target - this.#i;
      // a frame at a time; only a flick far across the text (more than 12 frames behind) catches up faster
      this.#i += Math.sign(gap) * (Math.abs(gap) > 12 ? Math.floor(Math.abs(gap) / 6) : 1);
      this.#started = true;
      this.#done = false;
      this.#restartFrame();
      this.#markFlow();
      this.#stats();
      if (this.#byBlock()) this.#paceLine();
    }
    const first = this.#wordEls[this.#frames[this.#i].start];
    this.#flowFrame = this.#i;
    this.#flowTop = first.offsetTop;
    this.#flowBase = this.#baseFor(this.#i);
    this.#free = this.#flowY - this.#flowBase;
    if (this.#i !== target) this.#followRaf = requestAnimationFrame(this.#follow);
    else this.#scrollTarget = null;
  };

  /**
   * The word at `y`, in the text's own coordinates, as a scroll goes through it: from the middle of one line to
   * the middle of the next, each word of the line takes its share of the way, so every word, and every frame,
   * passes under the anchor in turn (taking only each line's first word skipped the frames that start mid-line).
   */
  #wordAt(y: number) {
    const els = this.#wordEls;
    const mid = (e: HTMLElement) => e.offsetTop + e.offsetHeight / 2;
    // the first word whose line's middle is below y: it starts the next line
    let lo = 0;
    let hi = els.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (mid(els[m]) > y) hi = m;
      else lo = m + 1;
    }
    if (lo === 0) return 0;
    const top = els[lo - 1].offsetTop;
    let a = lo - 1;
    while (a > 0 && els[a - 1].offsetTop === top) a--;
    let z = lo;
    while (z < els.length && els[z].offsetTop === top) z++;
    const from = mid(els[a]);
    const to = z < els.length ? mid(els[z]) : from + els[a].offsetHeight;
    const t = Math.min(0.999, Math.max(0, (y - from) / (to - from)));
    return a + Math.floor(t * (z - a));
  }

  /** While paused: the whole sentence under the band, the frame in it marked, to read back if needed. */
  #showContext() {
    const { words } = this.#doc;
    const f = this.#frames[this.#i];
    if (!f) return void (this.#context.textContent = '');
    if (!this.#started && f.start === 0) {
      this.#context.textContent = coarse() ? this.#l.startTouch : this.#l.startKeys;
      return;
    }
    const s = words[f.start].sentence;
    let e = f.end;
    while (e < words.length && words[e].sentence === s && words[e].block === words[f.start].block) e++;
    const part = (a: number, b: number) => esc(join(words, a, b));
    const before = part(s, f.start);
    const after = part(f.end, e);
    const gap = (i: number) => (words[i]?.space ? ' ' : '');
    this.#context.innerHTML = `${before}${before ? gap(f.start) : ''}<mark>${part(f.start, f.end)}</mark>${after ? gap(f.end) : ''}${after}`;
  }

  #stats() {
    const total = this.#doc.words.length;
    const f = this.#frames[this.#i];
    // what has been read: up to the end of the frame on screen, once it has started
    const read = !f || !this.#started ? 0 : this.#done ? total : f.end;
    const leftMs = this.#done ? 0 : (this.#after[this.#i] ?? 0);
    const q = (s: string) => this.#q(s);
    q('[data-rate]').textContent = String(this.#s.wpm);
    q('[data-read]').textContent = this.#n(read);
    q('[data-total]').textContent = `/ ${this.#n(total)}`;
    const [left, hours] = duration(leftMs);
    const unit = hours ? this.#l.hours : this.#l.minutes;
    q('[data-left]').textContent = left;
    q('[data-left-unit]').textContent = unit;
    const p = total ? read / total : 0;
    q('[data-pct]').textContent = `${Math.round(p * 100)}%`;
    this.#q('.fill').style.width = `calc((100% - 4px) * ${p})`;
    this.#seek.value = String(f ? f.start : 0);
    this.#seek.setAttribute('aria-valuetext', this.#t('positionValue', { word: this.#n(read), total: this.#n(total), left, unit }));
    q('[data-state]').textContent = this.#playing ? this.#l.reading : this.#done ? this.#l.again : this.#l.play;
    q('[data-act="play"]').setAttribute('aria-pressed', String(this.#playing));
  }

  #controls() {
    const s = this.#s;
    const q = (sel: string) => this.#q<HTMLButtonElement>(sel);
    q('[data-wpm]').textContent = String(s.wpm);
    const para = this.#byBlock();
    q('[data-words]').textContent = para ? '¶' : String(s.words);
    q('[data-words]').setAttribute('aria-label', para ? this.#l.paragraph : this.#count('wordsAtATime', s.words));
    q('[data-size]').textContent = this.#effSize.toUpperCase();
    const align = this.#l[ALIGN_LABEL[s.align]];
    q('[data-act="align"]').textContent = align;
    q('[data-act="align"]').setAttribute('aria-label', this.#t('alignLabel', { align }));
    q('[data-act="wpm-"]').disabled = s.wpm <= WPM_MIN;
    q('[data-act="wpm+"]').disabled = s.wpm >= WPM_MAX;
    q('[data-act="words-"]').disabled = !para && s.words <= 1;
    // in Flow, past six words comes a whole paragraph
    q('[data-act="words+"]').disabled = s.view === 'flow' ? para : s.words >= WORDS_MAX || !this.#fits(s.words + 1, 's');
    q('[data-act="view"]').textContent = this.#l[s.view];
    q('[data-act="view"]').setAttribute('aria-label', this.#t('viewLabel', { view: this.#l[s.view] }));
    q('[data-act="underline"]').textContent = s.underline ? this.#l.on : this.#l.off;
    q('[data-act="underline"]').setAttribute('aria-pressed', String(s.underline));
    q('[data-act="highlight"]').textContent = s.highlight ? this.#l.on : this.#l.off;
    q('[data-act="highlight"]').setAttribute('aria-pressed', String(s.highlight));
    q('[data-act="progress"]').textContent = s.progress ? this.#l.on : this.#l.off;
    q('[data-act="progress"]').setAttribute('aria-pressed', String(s.progress));
    q('[data-act="settings"]').setAttribute('aria-expanded', String(s.settings));
    q('[data-act="size-"]').disabled = this.#effSize === 's';
    q('[data-act="size+"]').disabled = this.#effSize === 'xl';
  }

  // ——— settings

  #set(change: Partial<Settings>, say: string) {
    const word = this.#frames[this.#i]?.start ?? 0;
    const s = this.#s;
    const before = this.#byBlock() ? 'paragraph' : String(s.words);
    // a size chosen now, not one a view comes back with: that pace fitted when it was left, and the band is still
    // hidden here when coming back from Flow (measured at no width, every word but one was taken off)
    const resized = change.size !== undefined;
    const to = this.#paceKey(change.view ?? s.view, change.para ?? s.para);
    if (to !== this.#paceKey()) {
      // each view, and Flow a paragraph at a time, comes back with its own pace
      const { wpm, words, size } = this.#paces[to];
      Object.assign(change, { wpm, words, size });
    }
    Object.assign(s, change);
    if (resized) {
      // a larger size makes room by taking words off the frame (more words, in turn, step the size down: #fit)
      while (s.view === 'sequence' && s.words > 1 && !this.#fits(s.words, s.size)) s.words--;
    }
    this.#paces[this.#paceKey()] = { wpm: s.wpm, words: s.words, size: s.size };
    if ((this.#byBlock() ? 'paragraph' : String(s.words)) !== before) this.#reframe(word);
    else this.#retime();
    this.#restartFrame();
    if (this.#playing) this.#schedule();
    this.#layout();
    this.#store();
    this.#say(say);
    if (change.view) {
      if (this.getAttribute('view') !== change.view) this.setAttribute('view', change.view);
      if (this.#root.activeElement === this.#band || this.#root.activeElement === this.#flow) this.#target().focus();
      this.dispatchEvent(new CustomEvent('focusreaderview', { bubbles: true, detail: { view: change.view } }));
    }
  }

  #act(act: string) {
    const s = this.#s;
    const i = SIZES.indexOf(this.#effSize);
    switch (act) {
      case 'play':
        return this.toggle();
      case 'wpm-':
      case 'wpm+': {
        const wpm = clampWpm(s.wpm + (act === 'wpm+' ? WPM_STEP : -WPM_STEP));
        return this.#set({ wpm }, this.#t('wpmSaid', { wpm: this.#n(wpm) }));
      }
      case 'words-':
      case 'words+': {
        if (s.view === 'flow' && act === 'words+' && s.words >= WORDS_MAX && !s.para) return this.#set({ para: true }, this.#l.paragraph);
        if (s.view === 'flow' && act === 'words-' && s.para) return this.#set({ para: false }, this.#count('wordsAtATime', this.#paces.flow.words));
        const words = clampWords(s.words + (act === 'words+' ? 1 : -1));
        // more words per frame: the size shown steps down to fit them (#fit); fewer, and it grows back to the one chosen
        return this.#set({ words }, this.#count('wordsPerFrame', words));
      }
      case 'size-':
      case 'size+': {
        const size = SIZES[Math.max(0, Math.min(SIZES.length - 1, i + (act === 'size+' ? 1 : -1)))];
        return this.#set({ size }, this.#t('sizeSaid', { size: size.toUpperCase() }));
      }
      case 'view': {
        const view = VIEWS[(VIEWS.indexOf(s.view) + 1) % VIEWS.length];
        return this.#set({ view }, this.#t('viewSaid', { view: this.#l[view] }));
      }
      case 'underline':
        return this.#set({ underline: !s.underline }, s.underline ? this.#l.underlineOff : this.#l.underlineOn);
      case 'highlight':
        return this.#set({ highlight: !s.highlight }, s.highlight ? this.#l.highlightOff : this.#l.highlightOn);
      case 'progress':
        return this.#set({ progress: !s.progress }, s.progress ? this.#l.progressOff : this.#l.progressOn);
      case 'settings':
        return this.#set({ settings: !s.settings }, s.settings ? this.#l.settingsOff : this.#l.settingsOn);
      case 'align': {
        const align = ALIGNS[(ALIGNS.indexOf(s.align) + 1) % ALIGNS.length];
        return this.#set({ align }, this.#t('alignSaid', { align: this.#l[ALIGN_LABEL[align]].toLocaleLowerCase(this.#lang()) }));
      }
    }
  }

  #store() {
    if (!this.hasAttribute('persist')) return;
    try {
      localStorage.setItem(STORE, JSON.stringify({ view: this.#s.view, align: this.#s.align, underline: this.#s.underline, highlight: this.#s.highlight, para: this.#s.para, progress: this.#s.progress, settings: this.#s.settings, paces: this.#paces }));
    } catch {
      /* private mode: nothing kept */
    }
  }

  /** The view, the alignment and each view's pace, as this browser kept them. */
  #restore() {
    try {
      const v = JSON.parse(localStorage.getItem(STORE) ?? '{}');
      if (ALIGNS.includes(v.align)) this.#s.align = v.align;
      if (typeof v.underline === 'boolean') this.#s.underline = v.underline;
      if (typeof v.highlight === 'boolean') this.#s.highlight = v.highlight;
      if (typeof v.para === 'boolean') this.#s.para = v.para;
      if (typeof v.progress === 'boolean') this.#s.progress = v.progress;
      if (typeof v.settings === 'boolean') this.#s.settings = v.settings;
      if (VIEWS.includes(v.view)) this.#s.view = v.view;
      for (const view of [...VIEWS, 'paragraph'] as PaceKey[]) {
        const p = v.paces?.[view];
        if (!p) continue;
        const pace = this.#paces[view];
        if (typeof p.wpm === 'number') pace.wpm = clampWpm(p.wpm);
        if (typeof p.words === 'number') pace.words = clampWords(p.words);
        if (SIZES.includes(p.size)) pace.size = p.size;
      }
    } catch {
      /* nothing kept, or private mode */
    }
  }

  // ——— input

  #wire() {
    if (this.#fr.dataset.wired) return;
    this.#fr.dataset.wired = '1';
    this.#fr.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLElement>('[data-act]');
      if (b) this.#act(b.dataset.act!);
      else if ((e.target as Element).closest('[data-door]')) {
        if (this.#dialog.open) this.close();
        else this.open();
      }
    });
    // the band and the flow: a tap plays or pauses, a drag or a scroll moves (#gestures)
    for (const el of [this.#band, this.#flow]) this.#gestures(el);
    this.#fr.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') this.#wake();
    });
    this.#fr.addEventListener('pointerdown', () => this.#wake());
    this.#fr.addEventListener('focusin', () => {
      this.#engage(true);
      this.#wake();
    });
    // open on a phone, Safari brings its bars back on any scroll, even of a page that cannot move: none here
    this.#dialog.addEventListener(
      'touchmove',
      (e) => {
        if (e.target !== this.#seek && !this.#bars) e.preventDefault();
      },
      { passive: false },
    );
    this.#seek.addEventListener('input', () => this.#go(Number(this.#seek.value)));
    this.#dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      this.close();
    });
  }

  /**
   * Taps, drags and scrolls on the band or the flow. A tap or a click anywhere on them plays or pauses, and does
   * nothing else. A drag or a scroll goes a frame back or on; in Flow while paused, it scrolls the text freely
   * instead (a touch scroll glides on once the finger is up).
   */
  #gestures(el: HTMLElement) {
    el.addEventListener('pointerdown', (e) => {
      this.#glideV = 0;
      this.#stopEase();
      if (e.pointerType === 'mouse') return;
      this.#drag = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, t: e.timeStamp, v: 0 };
    });
    // a drag on a touch screen moves the text in Flow (paused), or goes a frame back or on every SCROLL_STEP px
    el.addEventListener('pointermove', (e) => {
      const d = this.#drag;
      // while the browser's bars show, a swipe is the page's, to fold them
      if (!d || e.pointerType === 'mouse' || this.#bars) return;
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 12) return;
      d.moved = true;
      // Flow follows the finger up and down; Sequence takes the way it mostly goes, left or up being on
      const across = this.#s.view === 'sequence' && Math.abs(e.clientX - d.x) > Math.abs(e.clientY - d.y);
      const px = across ? e.clientX - d.lx : e.clientY - d.ly;
      const dt = e.timeStamp - d.t;
      if (dt > 0) d.v = 0.8 * (px / dt) + 0.2 * d.v;
      d.t = e.timeStamp;
      d.lx = e.clientX;
      d.ly = e.clientY;
      this.#move(px);
    });
    el.addEventListener('pointercancel', () => (this.#drag = null));
    el.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      const d = this.#drag;
      this.#drag = null;
      this.#wake();
      if (d?.moved) {
        // a flick goes on once the finger is up
        if (e.timeStamp - d.t < 80) this.#glideBy(d.v);
        return;
      }
      this.toggle();
    });
    // a scroll moves as a drag does: down or right is on. A stream of events (a trackpad, its own glide, a fast
    // swipe; Firefox sends larger and more of them than Chrome) is followed as it comes, never sped up. Only a
    // notch, counted in lines or pages, or large and on its own, glides here, so a spun wheel runs on too. One
    // event never moves more than WHEEL_MAX, so no single delta jumps a paragraph.
    el.addEventListener(
      'wheel',
      (e) => {
        if (!this.#dialog.open && !this.#engaged) return;
        e.preventDefault();
        this.#wake();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
        const on = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
        const px = Math.max(-WHEEL_MAX, Math.min(WHEEL_MAX, -on));
        const gap = e.timeStamp - this.#lastWheel;
        this.#lastWheel = e.timeStamp;
        const notch = e.deltaMode !== 0 || (Math.abs(on) >= 50 && gap > NOTCH_GAP);
        if (notch) return this.#glideBy(px * WHEEL_GLIDE, true);
        // the hand takes over from a glide
        this.#glideV = 0;
        this.#ease(px);
      },
      { passive: false },
    );
  }

  /**
   * Moves by `px` as a hand would: in Flow while paused, the text itself (the reading place follows); otherwise
   * a frame back or on every SCROLL_STEP px, up or left being on.
   */
  /**
   * A scroll event: in Flow while paused, the text eases towards where the scroll points, a screen frame at a
   * time (at most EASE_MAX), so the highlight passes over every frame on the way, whether the browser sends many
   * small events (Chrome) or fewer large ones (Firefox). Elsewhere, as #move.
   */
  #ease(px: number) {
    if (this.#s.view !== 'flow' || this.#playing || !this.#wordEls.length) return this.#move(px);
    const anchor = this.#anchor();
    const from = this.#easeTo ?? this.#flowY;
    this.#easeTo = Math.max(anchor - this.#text.offsetHeight, Math.min(anchor, from + px));
    if (!this.#easeRaf) this.#easeRaf = requestAnimationFrame(this.#easeStep);
  }

  #easeStep = () => {
    this.#easeRaf = 0;
    if (this.#easeTo === null || this.#playing || this.#s.view !== 'flow') return void (this.#easeTo = null);
    const left = this.#easeTo - this.#flowY;
    if (Math.abs(left) < 1) return void (this.#easeTo = null);
    const step = reducedMotion() ? left : Math.sign(left) * Math.min(Math.abs(left) * 0.45 + 1, EASE_MAX);
    const before = this.#flowY;
    this.#scrollBy(step);
    // at an end, the text cannot follow: stop there
    if (this.#flowY === before) return void (this.#easeTo = null);
    this.#easeRaf = requestAnimationFrame(this.#easeStep);
  };

  /** Stops an easing scroll: the reading place moved some other way (a key, Play, a seek, a resize). */
  #stopEase() {
    this.#easeTo = null;
    cancelAnimationFrame(this.#easeRaf);
    this.#easeRaf = 0;
    this.#scrollTarget = null;
    cancelAnimationFrame(this.#followRaf);
    this.#followRaf = 0;
  }

  #move(px: number) {
    if (this.#scrollBy(px)) return;
    this.#wheel -= px;
    const steps = Math.trunc(this.#wheel / SCROLL_STEP);
    if (steps) {
      this.#wheel -= steps * SCROLL_STEP;
      this.#step(steps);
    }
  }

  /**
   * Goes on moving after a flick or a wheel's notch, slowing down as a page does on a phone (GLIDE_DECAY a
   * millisecond), until it nearly stops, reaches an end, or reading starts. Each new notch adds to the speed, so
   * a wheel spun freely keeps it going. Paused only; with reduced motion, a notch moves at once instead.
   */
  #glideBy(v: number, add = false) {
    if (this.#playing || reducedMotion()) {
      if (add) this.#move(v / WHEEL_GLIDE);
      return;
    }
    this.#glideV = Math.max(-GLIDE_MAX, Math.min(GLIDE_MAX, add ? this.#glideV + v : v));
    if (this.#gliding) return;
    this.#gliding = true;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(32, now - last);
      last = now;
      this.#glideV *= Math.pow(GLIDE_DECAY, dt);
      const at = `${this.#i}|${this.#flowY}`;
      this.#move(this.#glideV * dt);
      const stuck = at === `${this.#i}|${this.#flowY}` && Math.abs(this.#glideV * dt) >= 1 && this.#s.view === 'flow';
      if (Math.abs(this.#glideV) < 0.015 || this.#playing || stuck) {
        this.#glideV = 0;
        this.#gliding = false;
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /**
   * Keys reach it from the whole document: while it is open, or once it has been used on the page and until
   * something else is. Listening on the panel alone missed them in Safari, where a click leaves the focus on the
   * page (buttons take none) and a modal dialog can keep it on itself.
   */
  #onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const path = e.composedPath();
    const inside = path.includes(this.#fr);
    if (!inside && !this.#dialog.open && !this.#engaged) return;
    const t = path[0] as HTMLElement;
    if (!inside && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName ?? ''))) return;
    this.#key(e);
  };

  /**
   * A press inside the panel engages it; one elsewhere lets the keys go back to the page, except inside an
   * element around it marked `data-focus-reader-scope` (a page's own controls for it, as the Lab's playground).
   */
  #onPointerDown = (e: PointerEvent) => {
    const path = e.composedPath();
    const scope = this.closest('[data-focus-reader-scope]');
    this.#engage(path.includes(this.#fr) || (!!scope && path.includes(scope)));
  };

  #engage(on: boolean) {
    this.#engaged = on;
    this.#fr.classList.toggle('engaged', on);
  }

  #key(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    this.#wake();
    switch (e.key) {
      case ' ':
      case 'k':
        e.preventDefault();
        this.toggle();
        break;
      // on the progress slider too, so ← → always go a frame, as everywhere else, not the slider's own steps
      // a frame back or on, in both views, so every part of the text is the one being read in turn
      case 'ArrowLeft':
        e.preventDefault();
        this.#step(-1);
        break;
      case 'ArrowRight':
        e.preventDefault();
        this.#step(1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        this.#act('wpm+');
        break;
      case 'ArrowDown':
        e.preventDefault();
        this.#act('wpm-');
        break;
      case 'Escape':
        if (!this.#dialog.open) {
          e.preventDefault();
          this.pause();
        }
        break;
    }
  }

  /**
   * Labels back; while it plays, they fade out again after `after` ms without a move (sooner right after Play).
   * They stay while a control has the keyboard's focus, so it never sits on something invisible; a control a
   * click or a tap focused does not hold them.
   */
  #wake(after = QUIET_AFTER) {
    this.#fr.classList.remove('quiet');
    clearTimeout(this.#quietTimer);
    if (!this.#playing) return;
    this.#quietTimer = window.setTimeout(() => {
      const active = this.#root.activeElement;
      if (active && active !== this.#band && active !== this.#flow && active.matches(':focus-visible')) return;
      if (this.#playing) this.#fr.classList.add('quiet');
    }, after);
  }

  #say(text: string) {
    // the same words twice in a row are still read out
    this.#live.textContent = '';
    window.setTimeout(() => (this.#live.textContent = text), 30);
  }
}

const clampWpm = (v: number) => Math.max(WPM_MIN, Math.min(WPM_MAX, Math.round(v / WPM_STEP) * WPM_STEP));
const clampWords = (v: number) => Math.max(1, Math.min(WORDS_MAX, Math.round(v)));
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The nearest letter at or after `i` (a space or a comma is no place to rest the eye). */
function snapLetter(s: string, i: number) {
  for (let k = i; k < s.length; k++) if (/[\p{L}\p{N}]/u.test(s[k])) return k;
  return Math.min(i, s.length - 1);
}

/** "6:12" (minutes), or "1:02" and true (hours) past an hour. */
function duration(ms: number): [string, boolean] {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s >= 3600) return [`${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`, true];
  return [`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, false];
}

/** The focused element, through shadow roots. */
function deepActive(): Element | null {
  let a = document.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  return a;
}

if (typeof customElements !== 'undefined' && !customElements.get('focus-reader')) {
  customElements.define('focus-reader', FocusReader);
}

declare global {
  interface HTMLElementTagNameMap {
    'focus-reader': FocusReader;
  }
}
