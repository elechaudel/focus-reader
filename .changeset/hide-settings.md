---
'focus-reader': minor
---

A Settings button in the title's bar folds the settings away and brings them back. Folded away, they stay away paused and playing, so a scroll or a move no longer brings a row of settings back over the text. On a narrow panel the button is its gear alone. `settings="off"` opens a reader that way, as do `settings: false` in `defaults` and in the Astro integration's options, and the `settings` prop of `<FocusReader>`. Two new labels say the change: `settingsOn` and `settingsOff`.
