// /llms.txt (llmstxt.org): what the package is and where its documentation is, as Markdown, for a language model
// that has a question about it. The pages it lists are the documentation's own, as Markdown.
import type { APIRoute } from 'astro';
import { docPages } from '../lib/docs';
import { absolute, markdownPath, SUMMARY, VERSION } from '../lib/llms';
import { GITHUB, NPM } from '../lib/url';

export const GET: APIRoute = async ({ site }) => {
  const pages = await docPages();
  const docs = pages.map((p) => `- [${p.data.title}](${absolute(markdownPath(p), site)}): ${p.data.description}`).join('\n');
  const text = `# focus-reader

> ${SUMMARY}

Version ${VERSION}, MIT licence. The package is \`focus-reader\` on npm. It runs in the browser (the browsers of Baseline widely available) and needs no build step.

Install and use:

\`\`\`sh
npm install focus-reader
\`\`\`

\`\`\`html
<button onclick="document.querySelector('focus-reader').open()">Focus</button>
<focus-reader for="article-body" heading="A title" modal persist></focus-reader>
<script type="module">import 'focus-reader/element';</script>
\`\`\`

Without a build step, load it from a CDN: \`<script type="module" src="https://cdn.jsdelivr.net/npm/focus-reader/dist/src/register.js"></script>\`.

Things to get right when writing code with it:

- The element is \`<focus-reader>\`. \`for\` is the id of the element whose text it reads; without it, it reads a \`<template>\` inside it, or its own content.
- \`modal\` keeps it hidden until \`open()\` is called. Without \`modal\` it sits in the page and fills its box, whose size the page sets.
- Its settings are attributes read once, when it joins the page: \`view\` (\`sequence\` or \`flow\`), \`wpm\` (100 to 800), \`words\` (1 to 6, or \`paragraph\` in Flow), \`size\` (\`s\`, \`m\`, \`l\`, \`xl\`), \`align\`, \`underline\`, \`highlight\`, \`progress\`, \`settings\`, \`persist\`.
- Colours and fonts are CSS custom properties named \`--fr-*\`, set on the element or around it. Its words are the \`labels\` attribute, as JSON.
- With Astro 7: \`focusReader()\` from \`focus-reader/astro\` in \`integrations\`, and the \`FocusReader\` component from \`focus-reader/astro/FocusReader.astro\` around an article.

## Docs

${docs}

## Optional

- [The whole documentation in one file](${absolute('llms-full.txt', site)}): every page above, one after the other
- [Playground](${absolute('playground/', site)}): a reader on a text of your own, with the code that gives it (a page to use in a browser)
- [Source](${GITHUB}): the repository, with the element in \`src/element.ts\` and its labels in \`src/labels.ts\`
- [Changelog](${GITHUB}/blob/main/CHANGELOG.md): what each version changed
- [npm](${NPM}): the package
`;
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
