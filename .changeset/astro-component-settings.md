---
"focus-reader": minor
---

`<FocusReader>` takes the settings a reader opens with, over the integration's: `wpm`, `words` (`'paragraph'` too), `size`, `align`, and `underline`, `highlight` and `progress` as `true` or `false`. Before, only `view` could be set per reader, and a page that wanted more wrote its `<focus-reader>` by hand. On the element, `underline="on"` and `highlight="on"` now write over a site's `defaults`, as `progress="off"` already did.
