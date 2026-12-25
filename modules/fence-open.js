function openFenceEditor(app, view, pos, editLanguage = false) {
    const { state } = view;
    if (state.readOnly || !liveParagraphs(state) || !state.facet(EditorView.editable)) return false;
    const line = state.doc.lineAt(pos);
    const block = fencedBlocks(state.doc).find(b => b.start <= line.number && b.end >= line.number);
    if (!block || isOpenFence(state, block)) return false;
    const model = fenceContent(state.doc, block);
    const index = line.number - block.start - 1;
    const cursor = index < 0 ? 0 : index >= model.rows.length ? model.body.length :
        model.rows.slice(0, index).reduce((sum, r) => sum + r.text.length + 1, 0) +
        Math.max(0, pos - line.from - model.rows[index].prefix.length);
    const widget = new FenceEditorWidget(app, model, cursor);
    const { from } = model.first, { to } = model.last;
    widget.raw = state.doc.sliceString(from, to);
    view.dispatch({ effects: showFence.of({ from, to, widget }) });
    const root = view.contentDOM.querySelector(":scope > .tybi-fence-editor");
    if (root) {
        if (editLanguage) {
            const language = root.querySelector(".tybi-fence-controls input");
            language.focus({ preventScroll: true });
            language.select();
        } else root.tybiEditor.focus();
        view.requestMeasure();
    }
    return !!root;
}

// Obsidian's Insert code block command wraps the current line in a pair
// of fences without annotating its transaction as keyboard input.
function insertedFence(tr) {
    if (!tr.docChanged || !tr.selection || tr.annotation(Transaction.userEvent) !== undefined) return false;
    const old = tr.startState.doc, line = old.lineAt(tr.startState.selection.main.head);
    if (tr.newDoc.lines !== old.lines + 2 || tr.newDoc.length !== old.length + 8) return false;
    return tr.newDoc.line(line.number).text === ticks &&
        tr.newDoc.line(line.number + 2).text === ticks &&
        tr.newDoc.line(line.number + 1).text === line.text;
}

function fenceEditorExtension(app) {
    const hooks = ViewPlugin.define(view => {
        const root = view.contentDOM;
        const click = event => {
            if (event.button || event.altKey || event.shiftKey || event.metaKey || event.ctrlKey ||
                view.state.readOnly || !liveParagraphs(view.state)) return;
            const el = event.target;
            if (el.closest(".tybi-fence-editor,.code-block-flair,.cm-fold-indicator,a,.cm-table-widget,button:not(.edit-block-button)")) return;
            const row = el.closest(".cm-lang-mermaid,.cm-line.HyperMD-codeblock,.tybi-row,.cm-preview-code-block");
            if (!row || row.parentElement !== root) return;
            if (row.matches(".cm-preview-code-block:not(.cm-lang-mermaid)") && !el.closest(".edit-block-button")) return;
            const widget = row.matches(".cm-preview-code-block");
            const pos = !widget && event.clientX ? view.posAtCoords({ x: event.clientX, y: event.clientY }) : null;
            const point = pos ?? view.posAtDOM(row);
            if (openFenceEditor(app, view, point, !!el.closest(".tybi-language"))) {
                event.preventDefault();
                event.stopImmediatePropagation();
            }
        };
        root.addEventListener("mousedown", click, true);
        root.addEventListener("click", click, true);
        return {
            update(u) {
                const state = u.state;
                if (!u.selectionSet || !state.selection.main.empty || state.field(activeFence, false) ||
                    u.startState.field(activeFence, false) || !liveParagraphs(state) ||
                    !u.transactions.some(tr => tr.isUserEvent("select") || tr.isUserEvent("input.type") ||
                        insertedFence(tr))) return;
                const pos = state.selection.main.head;
                if (!u.docChanged && !view.hasFocus) return;
                const n = state.doc.lineAt(pos).number;
                if (!fencedBlocks(state.doc).some(b => b.start < n && n < b.end)) return;
                queueMicrotask(() => {
                    if (view.state === state && root.isConnected && !view.composing)
                        openFenceEditor(app, view, pos);
                });
            },
            destroy() {
                root.removeEventListener("mousedown", click, true);
                root.removeEventListener("click", click, true);
            }
        };
    });
    return [Prec.highest(activeFence), hooks];
}
