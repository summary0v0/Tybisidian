// Standard tables keep Obsidian's editor, drag handles and clipboard logic.
// Only expose shortcuts when the host supplies the matching table commands.
function installNativeTools(view, root, table) {
    const native = () => root.cmTile?.widget;
    const actions = ["row-below", "row-above", "column-left", "column-right",
        "delete-rows", "delete-columns", "align-left", "align-center", "align-right"];
    if (!["insertRow", "removeRow", "insertColumn", "removeColumn", "setAlignment",
        "getSelectionBounds", "getSelectedCell"].every(name => typeof native()?.[name] === "function"))
        return null;
    function selection() {
        const w = native(), s = w?.getSelectionBounds?.();
        if (s) return { top: s.minRow, bottom: s.maxRow, left: s.minCol, right: s.maxCol };
        if (!w || !Number.isInteger(w.start)) return null;
        // The host stores each cell's range relative to the table start.
        const ranges = view.state.selection.ranges.map(r => ({ from: r.from - w.start, to: r.to - w.start }));
        const cell = w.getSelectedCell?.({ ranges });
        return cell ? cellRect(cell.row, cell.col) : null;
    }
    const api = {
        readonly: () => view.state.readOnly || !view.state.facet(EditorView.editable),
        selection,
        alignment: col => native()?.alignments[col] || "",
        supports: action => actions.includes(action),
        allowed(action) {
            if (["row-below", "column-right"].includes(action)) return true;
            const s = selection();
            if (!s) return false;
            if (action === "delete-rows") return s.top === s.bottom && s.top > 0;
            if (action === "delete-columns") return s.left === s.right && table.rows[0].cells.length > 1;
            return true;
        },
        run(action) {
            const w = native();
            if (!root.isConnected || !w || api.readonly() || !api.allowed(action)) return;
            const s = selection(), row = s?.top ?? 0, col = s?.left ?? 0;
            if (action === "row-below") return w.insertRow(s ? s.bottom + 1 : w.rows.length, col);
            if (action === "row-above") return w.insertRow(row, col);
            if (action === "delete-rows") return w.removeRow(row, col);
            if (action === "delete-columns") return w.removeColumn(row, col);
            if (action === "column-right" || action === "column-left") {
                const pos = action === "column-left" ? col : s ? s.right + 1 : w.alignments.length;
                return w.insertColumn(row, pos, w.alignments[col]);
            }
            if (action.startsWith("align-")) {
                const value = { "align-left": "start", "align-center": "center", "align-right": "end" }[action];
                w.setAlignment(Array.from({ length: s.right - col + 1 }, (_, i) => col + i), value);
            }
        }
    };
    return tableTools(root, table, api);
}

function nativeTableTools() {
    return ViewPlugin.define(view => {
        const c = view.contentDOM, win = c.ownerDocument.defaultView;
        const installed = new Map();
        let frame;
        const refresh = () => {
            frame = null;
            for (const [root, data] of installed) {
                if (root.parentElement !== c || !root.contains(data.table) || !data.table.rows[0]?.cells.length) {
                    data.tools.destroy();
                    installed.delete(root);
                } else data.tools.update();
            }
            if (!liveParagraphs(view.state) || view.state.readOnly) return;
            for (const root of c.querySelectorAll(":scope > .cm-table-widget:not(.is-loading)")) {
                if (installed.has(root)) continue;
                const table = root.querySelector(".table-wrapper > table.table-editor");
                if (!table?.tHead?.rows[0]?.cells.length) continue;
                const tools = installNativeTools(view, root, table);
                if (tools) installed.set(root, { table, tools });
            }
        };
        const schedule = () => { if (frame == null) frame = win.requestAnimationFrame(refresh); };
        const observer = new win.MutationObserver(records => {
            if (records.some(r => r.target === c || r.target.closest?.(".cm-table-widget"))) schedule();
        });
        observer.observe(c, { childList: true, subtree: true });
        schedule();
        return {
            update(u) { if (u.selectionSet || u.viewportChanged || u.docChanged || u.geometryChanged) schedule(); },
            destroy() {
                observer.disconnect();
                win.cancelAnimationFrame(frame);
                for (const entry of installed.values()) entry.tools.destroy();
            }
        };
    });
}
