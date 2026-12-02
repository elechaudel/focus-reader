// The playground's Markdown editor: CodeMirror 6 with its Markdown language, drawn with the site's tokens (they
// turn with the theme, so one theme does for light and dark): headings in the display face, the marks faint,
// what is strong, emphasised, quoted or code shown as such while it stays plain Markdown underneath.
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Annotation, EditorSelection, EditorState, type ChangeSpec } from '@codemirror/state';
import { EditorView, keymap, placeholder as placeholderText } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

export type Action = 'heading' | 'bold' | 'italic' | 'quote' | 'list' | 'link';

export interface MarkdownEditor {
  get(): string;
  /** Replaces the whole text, from the page (a sample, an article): `onChange` is not called. */
  set(text: string): void;
  run(action: Action): void;
  focus(): void;
}

interface Options {
  doc: string;
  label: string;
  placeholder: string;
  /** the text, each time it is changed from the editor */
  onChange(text: string): void;
}

/** A change made by the page, not by typing. */
const fromPage = Annotation.define<boolean>();

const theme = EditorView.theme({
  '&': {
    backgroundColor: 'var(--color-surface)',
    color: 'var(--color-text-strong)',
    // 16px: under it, Safari on iPhone zooms into a field when it takes the focus
    fontSize: '1rem',
  },
  // the focus shows on the frame around the toolbar and the editor
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--type-body-family)',
    lineHeight: '1.55',
    overflow: 'auto',
    scrollbarColor: 'var(--color-text-faint) transparent',
  },
  '.cm-content': { padding: '14px 0 24px', caretColor: 'var(--color-ink)' },
  '.cm-line': { padding: '0 16px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--color-ink)' },
  '.cm-placeholder': { color: 'var(--color-text-faint)' },
});

const heading = { fontFamily: 'var(--type-display-family)', color: 'var(--color-ink)', lineHeight: '1.1' };
const highlight = HighlightStyle.define([
  { tag: t.heading1, ...heading, fontSize: '1.8em' },
  { tag: t.heading2, ...heading, fontSize: '1.6em' },
  { tag: [t.heading3, t.heading4, t.heading5, t.heading6], ...heading, fontSize: '1.3em' },
  { tag: t.strong, fontWeight: '700', color: 'var(--color-ink)' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.quote, color: 'var(--color-text-muted)' },
  { tag: t.link, color: 'var(--color-text-cobalt)' },
  { tag: t.url, color: 'var(--color-text-muted)' },
  { tag: t.monospace, fontFamily: 'var(--font-dm-mono)', fontSize: '0.9em' },
  // the marks themselves: #, *, >, -, [ ]( )
  { tag: [t.processingInstruction, t.meta, t.contentSeparator, t.labelName], color: 'var(--color-text-faint)' },
]);

/** Wraps each selection in `mark`, or takes the marks off a selection that has them. */
function wrap(view: EditorView, mark: string) {
  const { state } = view;
  const n = mark.length;
  view.dispatch(
    state.changeByRange((range) => {
      const { from, to } = range;
      const inner = state.sliceDoc(from, to);
      // the marks are inside the selection…
      if (inner.length >= 2 * n && inner.startsWith(mark) && inner.endsWith(mark)) {
        return { changes: { from, to, insert: inner.slice(n, -n) }, range: EditorSelection.range(from, to - 2 * n) };
      }
      // …or just around it
      if (state.sliceDoc(from - n, from) === mark && state.sliceDoc(to, to + n) === mark) {
        return {
          changes: [
            { from: from - n, to: from },
            { from: to, to: to + n },
          ],
          range: EditorSelection.range(from - n, to - n),
        };
      }
      return {
        changes: [
          { from, insert: mark },
          { from: to, insert: mark },
        ],
        range: EditorSelection.range(from + n, to + n),
      };
    }),
    { userEvent: 'input', scrollIntoView: true },
  );
}

/** The lines the selections touch, each once. */
function lines(view: EditorView) {
  const { doc, selection } = view.state;
  const out = new Map<number, { from: number; text: string }>();
  for (const r of selection.ranges) {
    for (let pos = r.from; ; ) {
      const line = doc.lineAt(pos);
      out.set(line.number, line);
      if (line.to >= r.to) break;
      pos = line.to + 1;
    }
  }
  return [...out.values()];
}

/** Starts every line of the selection with `prefix`, or takes it off when they all have it. */
function prefix(view: EditorView, mark: string, has: RegExp) {
  const all = lines(view);
  const written = all.filter((l) => l.text.trim());
  const on = written.length > 0 && written.every((l) => has.test(l.text));
  const changes: ChangeSpec[] = (written.length ? written : all).map((l) => {
    const m = l.text.match(has);
    return on ? { from: l.from, to: l.from + m![0].length } : { from: l.from, insert: mark };
  });
  view.dispatch({ changes, userEvent: 'input', scrollIntoView: true });
}

/** The line's heading: none, then #, ##, ###, then none again. */
function cycleHeading(view: EditorView) {
  const changes: ChangeSpec[] = lines(view).map((l) => {
    const m = l.text.match(/^(#{1,6})\s+/);
    const level = m ? m[1].length : 0;
    const next = level >= 3 ? '' : `${'#'.repeat(level + 1)} `;
    return { from: l.from, to: l.from + (m ? m[0].length : 0), insert: next };
  });
  view.dispatch({ changes, userEvent: 'input', scrollIntoView: true });
}

/** `[the selection](url)`, the address selected to type or paste over; an address selected becomes the link's. */
function link(view: EditorView) {
  const { state } = view;
  view.dispatch(
    state.changeByRange((range) => {
      const text = state.sliceDoc(range.from, range.to);
      if (/^https?:\/\/\S+$/.test(text)) {
        return { changes: { from: range.from, to: range.to, insert: `[](${text})` }, range: EditorSelection.cursor(range.from + 1) };
      }
      const at = range.from + text.length + 3;
      return { changes: { from: range.from, to: range.to, insert: `[${text}](url)` }, range: EditorSelection.range(at, at + 3) };
    }),
    { userEvent: 'input', scrollIntoView: true },
  );
}

const ACTIONS: Record<Action, (view: EditorView) => void> = {
  heading: cycleHeading,
  bold: (v) => wrap(v, '**'),
  italic: (v) => wrap(v, '_'),
  quote: (v) => prefix(v, '> ', /^>\s?/),
  list: (v) => prefix(v, '- ', /^[-*+]\s+/),
  link,
};
const key = (action: Action) => (view: EditorView) => (ACTIONS[action](view), true);

export function createEditor(parent: HTMLElement, options: Options): MarkdownEditor {
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: options.doc,
      extensions: [
        history(),
        keymap.of([{ key: 'Mod-b', run: key('bold') }, { key: 'Mod-i', run: key('italic') }, { key: 'Mod-k', run: key('link') }, ...defaultKeymap, ...historyKeymap]),
        // Enter goes on with a list or a quote, Backspace takes its mark off
        markdown({ base: markdownLanguage, completeHTMLTags: false }),
        syntaxHighlighting(highlight),
        theme,
        EditorView.lineWrapping,
        placeholderText(options.placeholder),
        EditorView.contentAttributes.of({ 'aria-label': options.label, spellcheck: 'true', autocapitalize: 'sentences' }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((tr) => tr.annotation(fromPage))) options.onChange(update.state.doc.toString());
        }),
      ],
    }),
  });
  return {
    get: () => view.state.doc.toString(),
    set(text) {
      if (text === view.state.doc.toString()) return;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: EditorSelection.cursor(0), annotations: fromPage.of(true), scrollIntoView: true });
    },
    run(action) {
      ACTIONS[action](view);
      view.focus();
    },
    focus: () => view.focus(),
  };
}
