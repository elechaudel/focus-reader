// The documentation as plain Markdown, for a language model or anyone who would rather read the source: each page
// at /docs/<page>.md, all of them in /llms-full.txt, and their list in /llms.txt (llmstxt.org). The text is the
// pages' own Markdown, without what only a browser can show (the live readers) and with links made absolute.
import type { CollectionEntry } from 'astro:content';
import { LABELS } from '../../../src/labels.ts';
import pkg from '../../../package.json';
import { url } from './url';

type Page = CollectionEntry<'docs'>;

export const VERSION = pkg.version;
export const SUMMARY =
  '`<focus-reader>` is a custom element that shows a text a few words at a time, like subtitles, at a pace the reader picks, in a panel with its size and progress. It reads the article already on a page, which stays as it is. No dependency, no framework; an Astro integration and component come with it.';

/** The address of a page of the site, in full. */
export const absolute = (path: string, site: URL | undefined) => new URL(url(path), site).href;
/** Where a documentation page's Markdown is. */
export const markdownPath = (page: Page) => `docs/${page.id}.md`;

/** `fn` on every line outside a code fence; a line it returns null for is dropped. */
function outsideFences(text: string, fn: (line: string) => string | null): string {
  let fence: string | null = null;
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const mark = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) {
      fence = fence ? null : mark;
      out.push(line);
    } else if (fence) out.push(line);
    else {
      const next = fn(line);
      if (next !== null) out.push(next);
    }
  }
  return out.join('\n');
}

/** Every label and its default, as the page's own table shows them (LabelsTable.astro). */
function labelsTable(): string {
  const cell = (v: string) => v.replace(/\|/g, '\\|');
  const rows = Object.entries(LABELS).map(([key, value]) => `| \`${key}\` | ${Array.isArray(value) ? value.map(cell).join(' / ') : cell(value)} |`);
  return `## Every label\n\nThe ${rows.length} keys and their English defaults, from \`LABELS\`. A pair is \`one / other\`.\n\n| Key | Default |\n|---|---|\n${rows.join('\n')}`;
}

/** A page of the documentation as Markdown: its title and description, then its text. */
export function pageMarkdown(page: Page, site: URL | undefined): string {
  let live = false;
  let body = outsideFences(page.body ?? '', (line) => {
    // a live reader in the page: nothing to read in it
    if (/^<div class="tile">/.test(line)) live = true;
    if (live) {
      if (/^<\/div>/.test(line)) live = false;
      return null;
    }
    // links to the other pages, to their Markdown
    return line.replace(/\]\(\.\.\/([a-z0-9-]+)\/(#[^)]*)?\)/g, (_, id: string, hash = '') => `](${absolute(`docs/${id}.md`, site)}${hash})`);
  });
  body = body.replace(/\n{3,}/g, '\n\n').trim();
  if (page.id === 'labels') body += `\n\n${labelsTable()}`;
  return `# ${page.data.title}\n\n> ${page.data.description}\n\n${body}\n`;
}

/** The same, one level down, to sit under a file's own title. */
export const demoted = (markdown: string) => outsideFences(markdown, (line) => (/^#{1,5}\s/.test(line) ? `#${line}` : line));
