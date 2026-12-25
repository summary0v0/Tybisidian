const { isolateHistory, undo: undoTable, redo: redoTable } = require("@codemirror/commands");

function tableCellAt(target, table) {
    const cell = target?.closest?.("th,td");
    return cell?.closest("table") === table ? cell : null;
}
function cellPosition(cell) { return cellRect(cell.parentElement.rowIndex, cell.cellIndex); }
function insideGrid(rect, point) {
    return rect && rect.top <= point.top && point.top <= rect.bottom &&
        rect.left <= point.left && point.left <= rect.right;
}

class GridEditor {
    constructor(widget, view, root, table) {
        this.view = view;
        this.root = root;
        this.table = table;
        this.box = root.querySelector(".tybi-table-viewport");
        this.model = widget.table;
        this.path = widget.path;
        this.doc = root.ownerDocument;
        this.win = this.doc.defaultView;
        this.grid = gridFromTable(this.model);
        this.controller = new this.win.AbortController();
        this.tools = tableTools(root, table, this);
        root.tabIndex = -1;
        root.setAttribute("aria-label", labelForUI("Table", "表格"));
        const on = (el, type, fn) => el.addEventListener(type, fn, { signal: this.controller.signal });
        on(root, "mousedown", e => this.mouseDown(e));
        on(root, "click", e => {
            if (this.suppressClick || this.readonly() || e.ctrlKey || e.metaKey || this.ignore(e)) return;
            const cell = tableCellAt(e.target, table);
            if (cell) this.commit(cellPosition(cell), true);
        });
        on(root, "contextmenu", e => {
            const cell = tableCellAt(e.target, table);
            if (!cell || this.readonly() || e.target.closest("a") ||
                (e.target === this.input && this.input.selectionStart !== this.input.selectionEnd &&
                 this.input.selectionEnd - this.input.selectionStart < this.input.value.length)) return;
            const point = cellPosition(cell);
            if (!insideGrid(this.rect, point)) this.select(point);
            this.tools.menu(e);
        });
        on(root, "keydown", e => this.key(e));
        on(root, "paste", e => this.paste(e));
        for (const type of ["copy", "cut"]) on(root, type, e => this.copy(e));
        for (const type of ["beforeinput","input","keyup","compositionstart","compositionend"]) on(root, type, e => e.stopPropagation());
        on(root, "focusout", e => {
            if (root.contains(e.relatedTarget) || this.tools.bar.contains(e.relatedTarget)) return;
            this.win.clearTimeout(this.blur);
            this.blur = this.win.setTimeout(() => {
                if (!this.current() || root.contains(this.doc.activeElement) ||
                    this.doc.activeElement?.closest(".menu,.tybi-grid-bar") || this.drag || this.menuOpen) return;
                this.commit(null, false);
            }, 0);
        });
        // A click on the Markdown editor can replace this widget before a
        // deferred blur runs. Commit the draft while its source still exists.
        this.doc.addEventListener("pointerdown", e => {
            if (!this.rect || root.contains(e.target) || this.tools.bar.contains(e.target) ||
                this.menuOpen || e.target.closest?.(".menu,.suggestion-container,.modal-container")) return;
            this.commit(null);
        }, { capture: true, signal: this.controller.signal });
    }
    destroy() {
        this.controller.abort();
        this.drag?.abort();
        this.win.clearTimeout(this.blur);
        this.tools.destroy();
    }
    readonly() { return this.view.state.readOnly || !this.view.state.facet(EditorView.editable); }
    current() {
        if (this.controller.signal.aborted || !this.root.isConnected) return false;
        const t = this.model;
        return listTables(this.view.state.doc).some(a => a.from === t.from && a.start === t.start && a.source === t.source);
    }
    selection() { return this.rect; }
    alignment(col) {
        const rule = this.grid.align[col];
        return rule.endsWith(":") ? rule.startsWith(":") ? "center" : "right" : rule.startsWith(":") ? "left" : "";
    }
    supports() { return true; }
    allowed(action) {
        if (this.readonly()) return false;
        if (["source", "row-below", "column-right"].includes(action)) return true;
        const s = this.rect;
        if (!s) return false;
        const last = this.grid.rows.length - 1, right = this.grid.align.length - 1;
        switch (action) {
            case "delete-rows": return s.bottom - s.top < last;
            case "delete-columns": return s.right - s.left < right;
            case "move-up": return s.top > 0;
            case "move-down": return s.bottom < last;
            case "move-left": return s.left > 0;
            case "move-right": return s.right < right;
            default: return true;
        }
    }
    run(action) {
        if (!this.current() || !this.allowed(action)) return;
        if (action === "source") {
            this.saveInput();
            const start = this.model.from;
            this.apply(null);
            const fresh = listTables(this.view.state.doc).find(t => t.from === start);
            if (fresh) tableSource(this.view, fresh);
            return;
        }
        const target = this.rect || (action === "row-below" ?
            cellRect(this.grid.rows.length - 1, 0) : cellRect(0, this.grid.align.length - 1));
        this.saveInput();
        const next = gridAction(this.grid, action, target);
        this.apply(next || target, /^(row-|column-)/.test(action));
    }
    saveInput(cancel = false) {
        if (!this.input) return;
        const input = this.input, { top, left } = this.editing;
        this.input = null;
        if (!cancel && !this.readonly() && input.value !== this.original)
            this.grid.rows[top][left] = gridEscape(input.value);
        input.parentElement?.classList.remove("tybi-editing");
        input.parentElement?.style.removeProperty("height");
        input.remove();
    }
    commit(target, edit = false, cancel = false) {
        if (!this.current()) return;
        this.saveInput(cancel);
        this.apply(target, edit);
    }
    // Write the cell edit and any accompanying structural action together.
    // Only restore focus in the new widget at the same source position.
    apply(target, edit = false) {
        if (!this.current() || this.readonly()) return;
        const { from, to } = this.model;
        const insert = gridMarkdown(this.grid, this.model), view = this.view;
        if (insert === view.state.doc.sliceString(from, to)) return this.activate(target, edit);
        const left = this.box.scrollLeft;
        view.dispatch({ changes: { from, to, insert }, annotations: isolateHistory.of("full"),
            userEvent: "input.tybi.grid" });
        this.restore(target, edit, left);
    }
    restore(target, edit, left) {
        const root = this.view.contentDOM.querySelector('.tybi-list-table[data-start="' + this.model.from + '"]');
        root?.tybiReady?.then(() => {
            const editor = root.tybiGrid;
            if (!editor?.current()) return;
            editor.box.scrollLeft = left;
            if (target && gridValidRect(editor.grid, target)) editor.activate(target, edit);
        });
    }
    select(rect, anchor, head) {
        for (const cell of this.table.querySelectorAll(".tybi-selected")) {
            cell.classList.remove("tybi-selected","tybi-top-edge","tybi-bottom-edge","tybi-left-edge","tybi-right-edge");
            cell.removeAttribute("aria-selected");
        }
        this.rect = rect;
        this.anchor = anchor || (rect && cellRect(rect.top, rect.left));
        this.head = head || (rect && cellRect(rect.bottom, rect.right));
        if (rect) for (let r = rect.top; r <= rect.bottom; r++) {
            for (let c = rect.left; c <= rect.right; c++) {
                const cell = this.table.rows[r].cells[c];
                cell.classList.add("tybi-selected");
                cell.setAttribute("aria-selected", "true");
                if (r === rect.top) cell.classList.add("tybi-top-edge");
                if (r === rect.bottom) cell.classList.add("tybi-bottom-edge");
                if (c === rect.left) cell.classList.add("tybi-left-edge");
                if (c === rect.right) cell.classList.add("tybi-right-edge");
            }
        }
        this.tools.update();
    }
    activate(rect, edit = false) {
        if (!rect) { this.select(null); return; }
        if (!gridValidRect(this.grid, rect) || this.readonly()) return;
        const { top, left } = rect, cell = this.table.rows[top].cells[left];
        this.select(edit ? cellRect(top, left) : rect);
        cell.scrollIntoView({ block: "nearest", inline: "nearest" });
        if (!edit) {
            this.root.focus({ preventScroll: true });
            return;
        }
        this.editing = cellRect(top, left);
        cell.classList.add("tybi-editing");
        const input = this.input = cell.createEl("textarea", { cls: "tybi-cell-editor",
            attr: { "aria-label": labelForUI(`Row ${top + 1}, column ${left + 1}`, `第 ${top + 1} 行第 ${left + 1} 列`), rows: "1", spellcheck: "false" } });
        input.value = this.original = this.grid.rows[top][left].replace(/<br\s*\/?>/gi, "\n");
        const fit = () => {
            // Reserve space in the row for soft wraps and Shift+Enter so the
            // viewport never clips the editor at the bottom of the table.
            cell.style.removeProperty("height");
            if (input.offsetHeight > cell.clientHeight)
                cell.style.height = input.offsetHeight + 2 + "px";
        };
        input.addEventListener("input", fit);
        fit();
        input.focus({ preventScroll: true });
        input.select();
    }
    ignore(e) { return !!e.target.closest("a,button,textarea,input,.internal-embed"); }
    mouseDown(e) {
        const textDrag = e.target === this.input;
        if (e.button || this.readonly() || e.ctrlKey || e.metaKey || (!textDrag && this.ignore(e))) return;
        const cell = tableCellAt(e.target, this.table);
        if (!cell) return;
        if (!textDrag) e.preventDefault();
        this.suppressClick = true;
        this.drag?.abort();
        const drag = this.drag = new this.win.AbortController();
        const opts = { capture: true, signal: drag.signal };
        const first = cellPosition(cell), anchor = e.shiftKey && this.anchor || first;
        let head = first, multi = !!e.shiftKey;
        const show = () => this.select(gridBounds(anchor, head), anchor, head);
        if (multi) show();
        this.win.addEventListener("mousemove", event => {
            const over = tableCellAt(event.target, this.table);
            if (!over) return;
            const next = cellPosition(over);
            if (next.top === head.top && next.left === head.left) return;
            multi = true;
            head = next;
            show();
            over.scrollIntoView({ block: "nearest", inline: "nearest" });
        }, opts);
        const finish = () => {
            drag.abort();
            this.drag = null;
            this.win.setTimeout(() => { this.suppressClick = false; }, 0);
            if (textDrag && !multi) return;
            this.commit(gridBounds(anchor, head), !multi);
            if (multi && this.current()) show();
        };
        this.win.addEventListener("mouseup", finish, opts);
        this.win.addEventListener("blur", finish, opts);
    }
    copy(event) {
        event.stopPropagation();
        if (this.input || !this.rect || !event.clipboardData) return;
        event.preventDefault();
        event.clipboardData.setData("text/plain", gridCopy(this.grid, this.rect));
        if (event.type === "cut") this.run("clear");
    }
    paste(event) {
        event.stopPropagation();
        if (!event.clipboardData || !this.rect || this.readonly()) return;
        const text = event.clipboardData.getData("text/plain");
        if (!text || (this.input && !/[\n\r\t]/.test(text))) return;
        event.preventDefault();
        const values = gridClipboard(text), s = this.rect;
        this.saveInput();
        if (values.length === 1 && values[0].length === 1) {
            for (let r = s.top; r <= s.bottom; r++) this.grid.rows[r].fill(values[0][0], s.left, s.right + 1);
            this.apply(s);
        } else this.apply(gridPaste(this.grid, s.top, s.left, values));
    }
    key(e) {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229 || !this.rect || this.readonly()) return;
        const key = e.key, mod = e.ctrlKey || e.metaKey, input = this.input;
        const s = this.rect, { top, left } = this.head;
        const cols = this.grid.align.length, rows = this.grid.rows.length;
        const take = fn => { e.preventDefault(); fn(); };
        if (key === "Escape") return take(() => {
            if (input) this.commit(s, false, true);
            else { this.select(null); this.view.focus(); }
        });
        if (mod) {
            const k = key.toLowerCase();
            if (k === "a" && (!input || e.shiftKey))
                return take(() => this.commit({ top: 0, left: 0, bottom: rows - 1, right: cols - 1 }));
            if (k === "s") return take(() => this.commit(s));
            if ((k === "z" || k === "y") && (!input || input.value === this.original)) {
                return take(() => {
                    const offset = this.box.scrollLeft;
                    const command = k === "y" || e.shiftKey ? redoTable : undoTable;
                    if (command(this.view)) this.restore(s, false, offset);
                });
            }
            if (key === "Enter") return take(() => this.run(e.shiftKey ? "row-above" : "row-below"));
            if (input && ["b","i","k"].includes(k)) return take(() => {
                const a = input.selectionStart, b = input.selectionEnd;
                const marker = k === "b" ? "**" : k === "i" ? "*" : "[";
                const end = k === "k" ? "]()" : marker;
                input.setRangeText(marker + input.value.slice(a, b) + end, a, b);
                const start = k === "k" && a !== b ? b + 3 : a + marker.length;
                input.setSelectionRange(start, k === "k" ? start : b + marker.length);
            });
            return;
        }
        if (key === "Tab" || key === "Enter") {
            if (input && e.shiftKey && key === "Enter") return;
            e.preventDefault();
            if (key === "Enter" && !input) return this.commit(cellRect(top, left), true);
            const index = top * cols + left + (key === "Tab" ? e.shiftKey ? -1 : 1 : cols);
            if (index < 0) {
                this.commit(null);
                this.view.dispatch({ selection: { anchor: Math.max(0, this.model.from - 1) } });
                return this.view.focus();
            }
            if (index >= rows * cols) {
                this.saveInput();
                gridAction(this.grid, "row-below", cellRect(rows - 1, 0));
                return this.apply(cellRect(rows, key === "Tab" ? 0 : left), true);
            }
            return this.commit(cellRect(Math.floor(index / cols), index % cols), true);
        }
        const arrows = { ArrowUp: [-1,0], ArrowDown: [1,0], ArrowLeft: [0,-1], ArrowRight: [0,1] };
        const step = arrows[key];
        if (step) {
            if (input && (e.shiftKey || (input.selectionStart !== input.selectionEnd && !step[0]) ||
                (step[1] < 0 && input.selectionStart) || (step[1] > 0 && input.selectionEnd !== input.value.length) ||
                (step[0] && input.value.includes("\n")))) return;
            e.preventDefault();
            const next = cellRect(Math.min(rows - 1, Math.max(0, top + step[0])),
                Math.min(cols - 1, Math.max(0, left + step[1])));
            if (e.shiftKey) {
                this.select(gridBounds(this.anchor, next), this.anchor, next);
                this.table.rows[next.top].cells[next.left].scrollIntoView({ block: "nearest", inline: "nearest" });
            } else this.commit(next, !!input);
            return;
        }
        if (input) return;
        if (key === "Delete" || key === "Backspace") return take(() => this.run("clear"));
        if (key === "F2") return take(() => this.commit(cellRect(top, left), true));
        if (key.length === 1 && !e.altKey) take(() => {
            this.activate(cellRect(top, left), true);
            this.input.value = key;
        });
    }
}
