const { EditorSelection } = require("@codemirror/state");

// A gap can span one or two source lines. Only decorated lines belong to it.
function paragraphGapAt(state, pos) {
    const rows = state.field(paragraphRows, false);
    if (!rows?.size) return null;
    const line = state.doc.lineAt(pos);
    const mark = rows.iter(line.from);
    if (!mark.value || mark.from !== line.from) return null;
    const part = mark.value.spec.part;
    const before = state.doc.line(line.number - (part === "lower" ? 2 : 1));
    const after = state.doc.line(line.number + (part === "upper" ? 2 : 1));
    // Start after the hidden heading / list marker in Live Preview.
    const prefix = /^ {0,3}(?:#{1,6}[ \t]+|(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?|(?:>[ \t]?)+)/.exec(after.text);
    return { part, from: before.to, to: after.from + (prefix?.[0].length ?? 0) };
}

function gapMouseSelection(view, event) {
    if (event.defaultPrevented || event.button !== 0 || event.detail > 1 || event.altKey ||
        event.metaKey || event.ctrlKey || view.composing || view.state.readOnly) return null;
    const row = event.target?.closest?.(".cm-line.tybi-paragraph-gap");
    if (!row || row.parentElement !== view.contentDOM || view.dom.closest(".cm-table-widget") ||
        !view.dom.parentElement?.classList.contains("is-live-preview")) return null;
    const bounds = paragraphGapAt(view.state, view.posAtDOM(row));
    if (!bounds) return null;
    const box = row.getBoundingClientRect();
    const above = bounds.part === "upper" ||
        (bounds.part === "whole" && event.clientY < box.top + box.height / 2);
    const start = above ? bounds.from : bounds.to;
    const anchor = event.shiftKey ? view.state.selection.main.anchor : start;
    let dragging = false, cancelled = false;
    return {
        get(move) {
            if (cancelled) return view.state.selection;
            if (Math.max(Math.abs(move.clientX - event.clientX), Math.abs(move.clientY - event.clientY)) > 4)
                dragging = true;
            const head = dragging ? view.posAtCoords({ x: move.clientX, y: move.clientY }, false) : start;
            return EditorSelection.single(anchor, head ?? start);
        },
        update(update) {
            if (update.docChanged || update.transactions.some(tr => tr.reconfigured)) cancelled = true;
            return false;
        }
    };
}

// A drag starting on ordinary text uses CodeMirror's own mouse selection style.
// Snap only its moving end. Keep keyboard navigation and document edits native.
function snapGapEndpoint(tr) {
    if (!tr.selection || tr.docChanged || tr.reconfigured || !tr.isUserEvent("select.pointer") ||
        tr.selection.ranges.length !== 1 || tr.startState.readOnly) return tr;
    const { anchor, head, empty } = tr.selection.main;
    const bounds = paragraphGapAt(tr.startState, head);
    if (!bounds) return tr;
    const end = (empty ? bounds.part === "upper" : head > anchor) ? bounds.from : bounds.to;
    return [tr, { selection: EditorSelection.single(empty ? end : anchor, end), sequential: true }];
}

function paragraphPointerExtension() {
    return [
        Prec.highest(EditorView.mouseSelectionStyle.of(gapMouseSelection)),
        EditorState.transactionFilter.of(snapGapEndpoint)
    ];
}
