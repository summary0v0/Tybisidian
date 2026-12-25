const { Annotation } = require("@codemirror/state");

// Obsidian 1.16 inserts this template, then moves the cursor in a second
// transaction using the *unindented* coordinates. Match only that follow-up.
const nativeTable = "|     |     |\n| --- | --- |\n|     |     |\n";
const tableInserted = Annotation.define();
const pendingTable = StateField.define({
    create: () => null,
    update: (_, tr) => tr.annotation(tableInserted) ?? null
});

// Obsidian inserts at the selection, which may still be on a different line
// when a context menu is opened with the mouse.
const tableMenuTargets = new WeakMap();
const observeTableMenu = EditorView.domEventObservers({
    contextmenu(event, view) {
        tableMenuTargets.delete(view);
        if (!event.clientX && !event.clientY) return;
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (pos != null) tableMenuTargets.set(view, { pos, doc: view.state.doc, time: Date.now() });
    }
});

function registerTableMenu(plugin) {
    plugin.registerEvent(plugin.app.workspace.on("editor-menu", (menu, editor) => {
        const view = editor.cm, state = view?.state;
        const target = tableMenuTargets.get(view);
        tableMenuTargets.delete(view);
        if (!plugin.settings.listBlocks || !state || state.readOnly || editor.inTableCell ||
            state.field(pendingTable, false) === undefined ||
            typeof editor.insertTable !== "function" || state.selection.ranges.length !== 1) return;
        const pos = target?.doc === state.doc && Date.now() - target.time < 2000
            ? target.pos : state.selection.main.head;
        const line = state.doc.lineAt(pos);
        if (protectedTableLine(state, line) || listTables(state.doc).some(t => pos >= t.from && pos <= t.to))
            return;
        // Promote the native entry instead of adding a second copy in its submenu.
        const existing = menu.items?.find(i => i.section === "selection.insert.basic" &&
            i.iconEl?.querySelector(".lucide-table"));
        const configure = entry => entry.setSection("insert").setTitle(labelForUI("Insert table", "插入表格")).setIcon("table")
            .onClick(() => {
                if (view.state.readOnly || view.state.doc !== state.doc || !view.dom.isConnected) return;
                if (view.state.selection.main.head !== pos || !view.state.selection.main.empty)
                    view.dispatch({ selection: { anchor: pos }, userEvent: "select.pointer" });
                editor.focus();
                editor.insertTable();
            });
        if (existing) configure(existing);
        else menu.addItem(configure);
    }));
}

function pastedTable(text) {
    const lines = text.replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, "").split("\n");
    if (lines.length < 2 || !lines[1].includes("|")) return null;
    const rows = lines.map(line => line.trimStart());
    const cells = rows.map(line => listTableCells({ text: line, from: 0 }, ""));
    if (!cells[0] || !cells.every(row => row && row.length === cells[0].length) ||
        !cells[1].every(cell => /^:?-+:?$/.test(cell.value))) return null;
    return rows;
}

function protectedTableLine(state, line) {
    for (let node = paragraphTree(state).resolveInner(line.to, -1); node; node = node.parent) {
        if (/frontmatter|codeblock|fencedcode|mathblock|htmlblock/i.test(node.name)) return true;
    }
    return !!openBefore(state.doc, line.number);
}

function tablePlacement(state, line, header = false) {
    const own = item(line.text);
    const append = !header && own?.body.trim();
    if (!own && (!space(line.text) || (!header && line.text.trim()))) return null;
    const owner = append ? own : continuationOwner(state.doc, line, own);
    if (!owner || !owner.body.trim() || protectedTableLine(state, line)) return null;
    // A blank line above the header is required by Obsidian Reading view.
    const alreadyBlank = line.number > 1 && !state.doc.line(line.number - 1).text.trim();
    // In tab-indented outlines one complete step gives the table its own
    // guide. Space-indented lists retain the original content column.
    const base = space(owner.prefix);
    const tabbed = /^\t+$/.test(base) && state.tabSize === 4;
    return { from: append ? line.to : line.from, indent: tabbed ? base + "\t" : owner.indent,
        before: append ? "\n\n" : alreadyBlank ? "" : "\n" };
}

function insertListTable(tr) {
    const state = tr.startState, range = state.selection.main;
    if (state.readOnly || state.selection.ranges.length !== 1 || !range.empty) return tr;
    const untagged = tr.annotation(Transaction.userEvent) === undefined;
    if (!tr.docChanged) {
        const pending = state.field(pendingTable, false);
        if (pending && untagged && tr.selection?.main.empty && tr.selection.main.head === pending.expected &&
            !tr.effects.length && !tr.reconfigured) return [];
        return tr;
    }
    if (!untagged && !tr.isUserEvent("input.paste")) return tr;
    const changes = [];
    tr.changes.iterChanges((from, to, _a, _b, insert) => changes.push({ from, to, insert }));
    if (changes.length !== 1) return tr;
    const edit = changes[0], line = state.doc.lineAt(range.head);
    if (edit.from !== line.to || edit.to !== edit.from || edit.insert.lines < 2) return tr;
    const text = edit.insert.toString(), lead = line.length ? "\n\n" : "\n";
    const native = untagged && text === lead + nativeTable;
    if (!native && (!liveParagraphs(state) || !tr.isUserEvent("input.paste") || range.head !== line.to)) return tr;
    const rows = pastedTable(text);
    if (!rows) return tr;
    const plan = tablePlacement(state, line);
    if (!plan) return tr;
    const { from, indent, before } = plan;
    const end = line.number === state.doc.lines;
    const insert = before + rows.map(row => indent + row).join("\n") + (end ? "\n" : "");
    const start = from + before.length;
    // In live preview the selection must stay outside the new widget.
    const outside = before && !end ? from : from + insert.length + (end ? 0 : 1);
    const anchor = liveParagraphs(state) ? outside : start + indent.length + 1;
    return {
        changes: { from, to: line.to, insert },
        selection: { anchor },
        annotations: native ? tableInserted.of({ start, expected: line.to + lead.length + 1 }) : [],
        userEvent: native ? "input.tybi.table" : "input.paste",
        scrollIntoView: true
    };
}

// A hand-written pipe header is only moved when Enter confirms the full row.
function enterTableHeader(view) {
    const state = view.state, sel = state.selection;
    if (view.composing || state.readOnly || sel.ranges.length !== 1 || !sel.main.empty ||
        !liveParagraphs(state)) return false;
    const line = state.doc.lineAt(sel.main.head), own = item(line.text);
    if (sel.main.head !== line.to || !own || !/^\|.+\|\s*$/.test(own.body)) return false;
    const plan = tablePlacement(state, line, true);
    if (!plan) return false;
    const insert = plan.before + plan.indent + own.body + "\n" + plan.indent;
    view.dispatch({ changes: { from: plan.from, to: line.to, insert },
        selection: { anchor: plan.from + insert.length }, userEvent: "input.tybi.table", scrollIntoView: true });
    return true;
}

// Spreadsheet applications put both an HTML table and TSV on the clipboard.
// Use the HTML only as a type hint so tab-indented code stays ordinary text.
function pasteSpreadsheet(event, view) {
    const { state } = view, data = event.clipboardData, range = state.selection.main;
    if (!data || !liveParagraphs(state) || state.readOnly || !range.empty ||
        state.selection.ranges.length !== 1 || !/<table[\s>]/i.test(data.getData("text/html"))) return false;
    const line = state.doc.lineAt(range.head);
    if (range.head !== line.to || protectedTableLine(state, line)) return false;
    const text = data.getData("text/plain");
    if (!text || !text.includes("\t")) return false;
    const cells = gridClipboard(text), cols = cells[0].length;
    if (cols < 2 || !cells.every(row => row.length === cols)) return false;
    const plan = tablePlacement(state, line);
    if (!plan && line.text.length) return false;
    const rows = [cells[0], Array(cols).fill("---"), ...cells.slice(1)];
    if (rows.length === 2) rows.push(Array(cols).fill(""));
    let insert = rows.map(row => "| " + row.join(" | ") + " |").join("\n");
    if (!plan) {
        if (line.number > 1 && state.doc.line(line.number - 1).text.trim()) insert = "\n" + insert;
        insert += "\n";
    }
    event.preventDefault();
    view.dispatch({ changes: { from: line.to, insert }, selection: { anchor: line.to + insert.length },
        userEvent: "input.paste", scrollIntoView: true });
    return true;
}

function tableInsertionExtension() {
    return [pendingTable, Prec.highest(observeTableMenu), EditorState.transactionFilter.of(insertListTable),
        Prec.highest(EditorView.domEventHandlers({ paste: pasteSpreadsheet })),
        Prec.highest(keymap.of([{ key: "Enter", run: enterTableHeader }])),
        EditorView.updateListener.of(update => {
            const request = update.state.field(pendingTable, false);
            if (!request || !liveParagraphs(update.state)) return;
            queueMicrotask(() => {
                const view = update.view;
                if (view.state.doc !== update.state.doc) return;
                const table = view.contentDOM.querySelector('.tybi-list-table[data-start="' + request.start + '"]');
                table?.tybiEdit?.(0);
            });
        })];
}
