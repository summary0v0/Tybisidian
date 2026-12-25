const { Component, MarkdownRenderer, editorInfoField, setIcon } = require("obsidian");
const tableDocuments = new WeakMap();

// A compact outline may put the pipe directly below the list marker.
// With a blank separator, use normal Markdown dedent rules instead.
function listTableOwner(doc, line) {
    const indent = space(line.text);
    if (!indent) return null;
    const above = line.number > 1 && item(doc.line(line.number - 1).text);
    if (above && above.body.trim() && space(above.prefix) === indent)
        return { ...above, number: line.number - 1 };
    return parentOf(doc, line, width(indent));
}

// Store exact source spans so a cell edit never reformats the other columns.
function listTableCells(line, indent) {
    const text = line.text;
    if (!text.startsWith(indent) || !text.includes("|")) return null;
    const pipes = [];
    for (let i = indent.length; i < text.length; i++) {
        if (text[i] === "\\") i++;
        else if (text[i] === "|") pipes.push(i);
    }
    if (!pipes.length) return null;
    if (pipes[0] !== indent.length) pipes.unshift(indent.length - 1);
    if (text.slice(pipes.at(-1) + 1).trim()) pipes.push(text.length);
    const cells = [];
    for (let i = 1; i < pipes.length; i++) {
        const start = pipes[i - 1] + 1, raw = text.slice(start, pipes[i]);
        const value = raw.trim();
        const from = line.from + start + (value ? raw.indexOf(value) : Math.ceil(raw.length / 2));
        cells.push({ value, from, to: from + value.length });
    }
    return cells.length ? cells : null;
}

function listTables(doc) {
    if (tableDocuments.has(doc)) return tableDocuments.get(doc);
    const tables = [];
    let fence = null;
    for (let n = 1; n < doc.lines; n++) {
        const line = doc.line(n), text = line.text, trim = text.trim();
        if (fence) {
            if (fence.test(trim)) fence = null;
            continue;
        }
        if (n === 1 && trim === "---") { fence = /^(?:---|\.\.\.)$/; continue; }
        const opening = /^(\x60{3,}|~{3,})/.exec(item(text)?.body || trim);
        if (opening) {
            fence = new RegExp("^" + opening[1][0] + "{" + opening[1].length + ",}$");
            continue;
        }
        if (trim === "$$") { fence = /^\$\$$/; continue; }
        if (trim.startsWith("<!--") && !trim.includes("-->")) { fence = /-->/; continue; }
        if (!/^[ \t]/.test(text) || !text.includes("|") || item(text)) continue;
        const indent = space(text);
        const divider = listTableCells(doc.line(n + 1), indent);
        if (!divider || !divider.every(c => /^:?-+:?$/.test(c.value))) continue;
        const header = listTableCells(line, indent);
        if (!header || header.length !== divider.length) continue;
        const owner = listTableOwner(doc, line);
        if (!owner) continue;
        const rows = [header];
        let end = n + 1;
        while (end < doc.lines) {
            const next = doc.line(end + 1);
            if (space(next.text) !== indent || item(next.text) || /^(?:\x60{3,}|~{3,}|>)/.test(next.text.trim())) break;
            const cells = listTableCells(next, indent);
            if (!cells || cells.length !== header.length) break;
            rows.push(cells);
            end++;
        }
        const to = doc.line(end).to;
        const source = doc.sliceString(line.from, to).split("\n").map(s => s.slice(indent.length)).join("\n");
        tables.push({ first: n, last: end, from: line.from, start: line.from + indent.length, to,
            rows, source, owner, indent, index: tables.length });
        n = end;
    }
    tableDocuments.set(doc, tables);
    return tables;
}

function tableSource(view, table) {
    view.dispatch({ selection: { anchor: table.rows[0][0].from }, scrollIntoView: true });
    view.focus();
}

class ListTableWidget extends WidgetType {
    constructor(app, table, path) {
        super();
        this.app = app;
        this.table = table;
        this.path = path;
    }
    eq(other) {
        return this.table.from === other.table.from && this.table.start === other.table.start &&
            this.table.source === other.table.source && this.table.index === other.table.index && this.path === other.path;
    }
    updateDOM(root) {
        // A preceding cell changed length. Keep the next table's DOM and
        // pending mouse event alive while updating its document offsets.
        const editor = root.tybiGrid;
        if (!editor || editor.model.source !== this.table.source || editor.model.index !== this.table.index ||
            editor.model.indent !== this.table.indent || editor.path !== this.path) return false;
        editor.model = this.table;
        root.dataset.start = this.table.from;
        return true;
    }
    toDOM(view) {
        const root = view.dom.ownerDocument.createElement("div");
        root.className = "tybi-list-table";
        root.dataset.start = this.table.from;
        const box = root.createDiv({ cls: "tybi-table-viewport markdown-rendered" });
        const component = root.tybiComponent = new Component();
        component.load();
        const fallback = () => {
            box.textContent = this.table.source;
            box.classList.add("tybi-table-fallback");
            const edit = root.createEl("button", { text: labelForUI("Edit table source", "编辑表格源码"), attr: { type: "button" } });
            edit.addEventListener("click", () => tableSource(view, this.table));
        };
        root.tybiReady = MarkdownRenderer.render(this.app, this.table.source, box, this.path, component).then(() => {
            if (!root.tybiComponent) return;
            const table = box.querySelector("table");
            if (!table || table.rows.length !== this.table.rows.length ||
                Array.from(table.rows).some(r => r.cells.length !== this.table.rows[0].length)) fallback();
            else root.tybiGrid = new GridEditor(this, view, root, table);
            view.requestMeasure();
        }).catch(error => {
            console.error("tybisidian: table", error);
            if (root.tybiComponent) fallback();
        });
        root.tybiEdit = index => root.tybiReady.then(() => {
            const cols = this.table.rows[0].length;
            if (root.tybiGrid?.current()) root.tybiGrid.activate(cellRect(Math.floor(index / cols), index % cols), true);
        });
        return root;
    }
    destroy(root) {
        root.tybiGrid?.destroy();
        root.tybiComponent?.unload();
        root.tybiComponent = root.tybiGrid = null;
        delete root.tybiEdit;
    }
}

function editingTable(state, table) {
    return state.selection.ranges.some(r => (r.head >= table.from && r.head <= table.to) ||
        (r.anchor >= table.from && r.anchor <= table.to));
}

function listTableDecorations(state, app) {
    if (!liveParagraphs(state)) return Decoration.none;
    const ranges = [], gaps = new Set();
    const path = editorInfoField && state.field(editorInfoField, false)?.file?.path || "";
    for (const table of listTables(state.doc)) {
        if (editingTable(state, table)) continue;
        // Keep the native indentation spans for guide geometry and fold behavior.
        ranges.push(Decoration.line({ class: "tybi-table-prefix" }).range(table.from));
        ranges.push(Decoration.replace({ block: true, widget: new ListTableWidget(app, table, path) })
            .range(table.start, table.to));
        for (const n of [table.first - 1, table.last + 1]) {
            if (n > 0 && n < state.doc.lines && !state.doc.line(n).text.trim()) gaps.add(n);
        }
    }
    const gapLine = Decoration.line({ class: "tybi-list-table-gap" });
    for (const n of gaps) ranges.push(gapLine.range(state.doc.line(n).from));
    return Decoration.set(ranges, true);
}
