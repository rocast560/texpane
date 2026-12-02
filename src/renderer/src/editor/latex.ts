import { closeBrackets } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  HighlightStyle,
  StreamLanguage,
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, type Extension, type Text } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import type { Diagnostic } from '@shared/api';

export const readOnlyCompartment = new Compartment();
export const wrapCompartment = new Compartment();

const theme = EditorView.theme(
  {
    '&': { color: '#d1d1d1', backgroundColor: '#262626', height: '100%' },
    '.cm-content': { caretColor: '#ff6c52', fontFamily: '"Cascadia Mono", Consolas, monospace', padding: '8px 0' },
    '.cm-scroller': { fontFamily: '"Cascadia Mono", Consolas, monospace', lineHeight: '1.55' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#ff6c52' },
    '&.cm-focused': { outline: 'none' },
    '.cm-gutters': { backgroundColor: '#262626', color: '#5f5f5f', border: 'none' },
    '.cm-activeLine': { backgroundColor: '#2e2e2e' },
    '.cm-activeLineGutter': { backgroundColor: '#2e2e2e', color: '#8a8a8a' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection':
      { backgroundColor: '#4a3a37' },
    '.cm-matchingBracket': { backgroundColor: '#3a3a3a', outline: '1px solid #5a5a5a' },
    '.cm-selectionMatch': { backgroundColor: '#3a3a3a' },
    '.cm-panels': { backgroundColor: '#2e2e2e', color: '#d1d1d1', borderColor: '#3a3a3a' },
    '.cm-panels input, .cm-panels button': { fontFamily: 'inherit' },
    '.cm-tooltip': { backgroundColor: '#2e2e2e', border: '1px solid #3a3a3a', color: '#d1d1d1' },
    '.cm-diagnostic': { padding: '4px 8px' },
    '.cm-diagnostic-error': { borderLeft: '3px solid #ff6c6c' },
    '.cm-diagnostic-warning': { borderLeft: '3px solid #e6b450' },
    '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy #ff6c6c', textUnderlineOffset: '3px' },
    '.cm-lintRange-warning': { backgroundImage: 'none', textDecoration: 'underline wavy #e6b450', textUnderlineOffset: '3px' },
    '.cm-lint-marker-error, .cm-lint-marker-warning': { width: '0.8em', height: '0.8em' },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  { tag: t.tagName, color: '#ff6c52' },
  { tag: t.keyword, color: '#e6b450' },
  { tag: t.comment, color: '#6f6f6f', fontStyle: 'italic' },
  { tag: t.bracket, color: '#9aa7b8' },
  { tag: t.atom, color: '#7fc77f' },
  { tag: t.number, color: '#c4a7e7' },
  { tag: t.string, color: '#7fc77f' },
  { tag: t.invalid, color: '#ff6c6c' },
]);

export function baseExtensions(softWrap: boolean, readOnly: boolean, onUpdate: Extension): Extension[] {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    history(),
    drawSelection(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    highlightSelectionMatches(),
    lintGutter(),
    StreamLanguage.define(stex),
    syntaxHighlighting(highlight),
    theme,
    keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
    wrapCompartment.of(softWrap ? EditorView.lineWrapping : []),
    readOnlyCompartment.of(EditorState.readOnly.of(readOnly)),
    onUpdate,
  ];
}

export function wrapExtension(softWrap: boolean): Extension {
  return softWrap ? EditorView.lineWrapping : [];
}

export function readOnlyExtension(readOnly: boolean): Extension {
  return EditorState.readOnly.of(readOnly);
}

/** Maps our 1-based line numbers to document ranges, clamped to the document. */
export function toCmDiagnostics(doc: Text, diags: Diagnostic[]): CmDiagnostic[] {
  return diags
    .filter((d) => d.line !== null)
    .map((d) => {
      const line = doc.line(Math.min(Math.max(d.line as number, 1), doc.lines));
      const lead = line.text.length - line.text.trimStart().length;
      const from = Math.min(line.from + lead, line.to);
      return { from, to: line.to, severity: d.severity, message: d.message };
    });
}

export function applyDiagnostics(view: EditorView, diags: Diagnostic[]): void {
  view.dispatch(setDiagnostics(view.state, toCmDiagnostics(view.state.doc, diags)));
}

export { EditorState, EditorView };
