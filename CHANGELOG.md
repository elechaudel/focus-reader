# focus-reader

## 0.5.0

### Minor Changes

- 971e979: A Settings button in the title's bar folds the settings away and brings them back. Folded away, they stay away paused and playing, so a scroll or a move no longer brings a row of settings back over the text. On a narrow panel the button is its gear alone. `settings="off"` opens a reader that way, as do `settings: false` in `defaults` and in the Astro integration's options, and the `settings` prop of `<FocusReader>`. Two new labels say the change: `settingsOn` and `settingsOff`.

## 0.4.0

### Minor Changes

- 04487d2: `<FocusReader>` takes the settings a reader opens with, over the integration's: `wpm`, `words` (`'paragraph'` too), `size`, `align`, and `underline`, `highlight` and `progress` as `true` or `false`. Before, only `view` could be set per reader, and a page that wanted more wrote its `<focus-reader>` by hand. On the element, `underline="on"` and `highlight="on"` now write over a site's `defaults`, as `progress="off"` already did.

## 0.3.0

### Minor Changes

- cf56b13: `words="paragraph"` starts a reader in Flow a paragraph at a time, which only the panel's Words setting could reach before. A site sets it for all its readers with `"flow": {"words": "paragraph"}` in `defaults`, or `flow: { words: 'paragraph' }` in the Astro integration.

## 0.2.0

### Minor Changes

- 9838d7e: Flow has a Highlight setting. Off, the whole text shows in the colour of the words being read, instead of the words ahead faint and the words read a step darker; the underline alone marks the place. `highlight="off"` on the element, `flow.highlight` in `defaults` and in the Astro integration's options. New labels: `highlight`, `highlightLabel`, `highlightOn`, `highlightOff`.
- 03267f3: While it plays, the figures and the progress bar now fade with the labels, and a move, a tap or a key brings them back. In Flow the two rulers move out to the panel's edges, so the text takes the room of the settings and the figures; a pause brings them back. The panel's new Progress setting keeps the figures and the bar in sight while it plays, as before: `progress="on"` on the element, `progress` in `defaults` and in the Astro integration's options. New labels: `progressLabel`, `progressOn`, `progressOff`.

### Patch Changes

- 4a9f021: Safari on iPhone: opened while the browser's bars show, the panel lets a swipe up scroll the page behind, which folds them, then locks as before. Closing puts the page back where it was. New label: `barsHint`.
- 1e7565c: The package has a site, focus-reader.elchdl.com: a landing page, the documentation and a playground. The README is shorter and links to it, and `homepage` points there.

## 0.1.0

### Minor Changes

- 0f0157a: First release: `<focus-reader>`, a text read a few words at a time in a panel with its pace, size and progress, in two views (Sequence and Flow, Flow also a paragraph at a time), with keys, touch, a screen reader's live region, labels in any language, and an Astro integration and component.
