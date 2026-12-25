const { editorLivePreviewField } = require("obsidian");
const { Decoration, EditorView, ViewPlugin, WidgetType } = require("@codemirror/view");
const frameCache = new WeakMap();

function frames(state) {
    if (editorLivePreviewField && state.field(editorLivePreviewField, false) === false) return [];
    const doc = state.doc;
    if (frameCache.has(doc)) return frameCache.get(doc);
    const list = [];
    openBefore(doc, doc.lines + 1, (b, end) => {
        if (!b.owner?.number || b.run !== ticks || end <= b.start + 1 ||
            /^(mermaid|math|query|dataview(js)?|tasks|chart|embed|ad-\S+)\b/i.test(b.info)) return;
        const first = doc.line(b.start + 1), last = doc.line(end - 1);
        // Do not conceal real content in manually spaced or malformed blocks.
        for (let n = b.start; n <= end; n++) {
            const text = doc.line(n).text;
            if (text && !text.startsWith(b.indent)) return;
        }
        list.push({ ...b, end, from: first.from + Math.min(first.length, b.indent.length), to: last.to,
            anchor: doc.line(b.owner.number).from + b.owner.prefix.length });
    });
    frameCache.set(doc, list);
    return list;
}

function selectedFrame(state) {
    if (state.selection.ranges.length !== 1) return;
    const r = state.selection.main;
    return frames(state).find(b => r.from >= b.from && r.to <= b.to);
}

class FrameLabel extends WidgetType {
    constructor(label) { super(); this.label = label; }
    eq(other) { return other.label === this.label; }
    toDOM(view) {
        const span = view.dom.ownerDocument.createElement("span");
        span.className = "tybi-language";
        span.textContent = this.label;
        span.title = labelForUI("Edit code language", "点击编辑代码语言");
        span.addEventListener("mousedown", event => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            const line = view.state.doc.lineAt(view.posAtDOM(span));
            view.dispatch({ selection: { anchor: line.to }, userEvent: "select.pointer" });
            view.focus();
        });
        return span;
    }
    ignoreEvent() { return false; }
}

function drawFrames(view) {
    const { state, viewport } = view;
    const rows = [], hidden = [];
    for (const b of frames(state)) {
        if (isOpenFence(state, b)) continue;
        const start = Math.max(b.start, state.doc.lineAt(viewport.from).number);
        const end = Math.min(b.end, state.doc.lineAt(viewport.to).number);
        const active = state.selection.main.head;
        const focused = active >= b.from && active <= b.to;
        for (let n = start; n <= end; n++) {
            const line = state.doc.line(n);
            const top = n === b.start, bottom = n === b.end;
            const editing = active >= line.from && active <= line.to;
            const kind = top ? "tybi-top" : bottom ? "tybi-bottom" :
                n === b.start + 1 ? "tybi-body tybi-first" : "tybi-body";
            rows.push(Decoration.line({ attributes: {
                class: "tybi-row " + kind + (focused ? " tybi-focused" : "") +
                    (editing && (top || bottom) ? " tybi-raw" : ""),
                "data-tybi-anchor": String(b.anchor), "data-tybi-depth": String(width(b.indent)),
                style: frameStyle(b)
            }}).range(line.from));
            if (top && !editing) {
                rows.push(Decoration.replace({ widget: new FrameLabel(b.info) }).range(line.from, line.to));
            } else if (line.length) {
                const prefix = Decoration.replace({}).range(line.from, line.from + b.indent.length);
                rows.push(prefix);
                hidden.push(prefix);
            }
        }
    }
    return { rows: Decoration.set(rows, true), hidden: Decoration.set(hidden, true) };
}

// Keep measurements on the editor, outside the rows recycled by CodeMirror.
function frameStyle(b) {
    const key = "--tybi-" + b.anchor;
    return [
        "--tybi-inset:var(" + key + "-x," + width(b.indent) * 0.52 + "em)",
        "--tybi-size:var(" + key + "-size,auto)",
        "--tybi-guide:var(" + key + "-image,none)",
        "--tybi-guide-x:var(" + key + "-left,0px)",
        "--tybi-guide-w:var(" + key + "-width,0px)"
    ].join(";") + ";";
}

function measureFrame(view, row, win) {
    const pos = Number(row.dataset.tybiAnchor);
    if (pos < view.viewport.from || pos > view.viewport.to) return;
    const point = view.domAtPos(pos);
    const el = point.node.nodeType === 1 ? point.node : point.node.parentElement;
    const owner = el?.closest(".cm-line");
    if (!owner || owner === row) return;
    const style = win.getComputedStyle(row);
    // Resolve everything in the content box, independent of the row's previous margin.
    const root = view.contentDOM;
    const box = root.getBoundingClientRect();
    const cs = win.getComputedStyle(root);
    const px = v => parseFloat(v) || 0;
    const scale = view.scaleX || 1;
    const origin = box.left + scale * (px(cs.paddingLeft) + px(cs.borderLeftWidth));
    const x = view.coordsAtPos(pos, 1)?.left;
    const right = Math.min(owner.getBoundingClientRect().right,
        box.right - scale * (px(cs.paddingRight) + px(cs.borderRightWidth)));
    if (!Number.isFinite(x) || x <= origin || right <= x) return;
    const values = { x: (x - origin) / scale + "px", size: (right - x) / scale + "px",
        image: "none", width: "0px", left: "0px" };
    const gradients = [];
    for (const indent of owner.querySelectorAll(".cm-indent")) {
        const guide = win.getComputedStyle(indent, "::before");
        const thickness = px(guide.borderInlineEndWidth);
        if (!thickness || guide.display === "none" || guide.content === "none") continue;
        const start = (indent.getBoundingClientRect().left - origin) / scale +
            px(guide.marginInlineStart) + px(guide.width) -
            (guide.boxSizing === "border-box" ? thickness : 0);
        if (start < 0 || start + thickness > (x - origin) / scale) continue;
        gradients.push("linear-gradient(to right,transparent " + start + "px," +
            guide.borderInlineEndColor + " " + start + "px " + (start + thickness) +
            "px,transparent " + (start + thickness) + "px)");
    }
    if (gradients.length) {
        values.image = gradients.join(",");
        values.left = ((origin - x) / scale - px(style.borderLeftWidth)) + "px";
        values.width = values.x;
    }
    return values;
}

const layout = ViewPlugin.fromClass(class {
    constructor(view) {
        this.view = view;
        this.names = new Set();
        this.measure = {
            read: () => {
                const root = view.contentDOM;
                const positions = new Map();
                for (const row of root.querySelectorAll(".tybi-row[data-tybi-anchor]")) {
                    const key = row.dataset.tybiAnchor;
                    if (!positions.has(key)) positions.set(key, measureFrame(view, row, root.ownerDocument.defaultView));
                }
                return positions;
            },
            write: positions => {
                const style = view.dom.style;
                for (const [key, values] of positions) {
                    if (!values) continue;
                    for (const [suffix, value] of Object.entries(values)) {
                        const name = "--tybi-" + key + "-" + suffix;
                        this.names.add(name);
                        if (style.getPropertyValue(name) !== value) style.setProperty(name, value);
                    }
                }
            }
        };
        this.win = view.contentDOM.ownerDocument.defaultView;
        this.remeasure = () => view.requestMeasure(this.measure);
        this.observer = new this.win.ResizeObserver(this.remeasure);
        this.observer.observe(view.contentDOM);
        this.win.addEventListener("resize", this.remeasure);
        this.win.visualViewport?.addEventListener("resize", this.remeasure);
        this.refresh();
    }
    destroy() {
        this.observer.disconnect();
        this.win.removeEventListener("resize", this.remeasure);
        this.win.visualViewport?.removeEventListener("resize", this.remeasure);
        this.resetOffsets();
    }
    resetOffsets() {
        for (const name of this.names) this.view.dom.style.removeProperty(name);
        this.names.clear();
    }
    refresh() {
        Object.assign(this, drawFrames(this.view));
        this.view.requestMeasure(this.measure);
    }
    update(u) {
        if (u.docChanged) this.resetOffsets();
        if (u.docChanged || u.viewportChanged || u.selectionSet || u.geometryChanged ||
            u.startState.field(activeFence, false) !== u.state.field(activeFence, false) ||
            (editorLivePreviewField && u.startState.field(editorLivePreviewField, false) !== u.state.field(editorLivePreviewField, false)))
            this.refresh();
    }
}, {
    decorations: v => v.rows,
    provide: plugin => EditorView.atomicRanges.of(view => view.plugin(plugin)?.hidden ?? Decoration.none)
});

function frameKey(key) {
    return view => {
        const s = view.state, r = s.selection.main;
        const b = selectedFrame(s);
        if (view.composing || s.readOnly || s.selection.ranges.length !== 1) return false;
        if (!b && key === "Enter" && r.empty) {
            const header = frames(s).find(f => s.doc.line(f.start).to === r.head);
            if (!header) return false;
            view.dispatch({ selection: { anchor: header.from }, scrollIntoView: true });
            return true;
        }
        if (!b) return false;
        const line = s.doc.lineAt(r.from);
        const left = Math.min(line.to, line.from + b.indent.length);
        const change = (from, to, insert) => {
            view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length },
                userEvent: "input.tybi", scrollIntoView: true });
            return true;
        };
        if (key === "Mod-a") {
            if (r.from === b.from && r.to === b.to && !r.empty) return false;
            view.dispatch({ selection: { anchor: b.from, head: b.to }, userEvent: "select" });
            return true;
        }
        if (key === "Home") {
            view.dispatch({ selection: { anchor: left } });
            return true;
        }
        if (key === "Enter") {
            const prefix = line.length ? space(line.text.slice(0, r.from - line.from)) : b.indent;
            return change(r.from, r.to, (line.length ? "" : b.indent) + "\n" + prefix);
        }
        if (key === "Backspace" || key === "Delete") {
            if (!r.empty) return change(r.from, r.to, "");
            if (key === "Backspace" && r.from === left)
                return line.number === b.start + 1 || change(s.doc.line(line.number - 1).to, left, "");
            if (key === "Delete" && r.from === line.to) {
                if (line.number === b.end - 1) return true;
                const next = s.doc.line(line.number + 1);
                return change(line.to, Math.min(next.to, next.from + b.indent.length), "");
            }
            return false;
        }
        const unit = " ".repeat(s.tabSize || 4);
        if (key === "Tab" && r.empty) return change(r.from, r.to, (line.length ? "" : b.indent) + unit);
        const edits = [];
        const last = s.doc.lineAt(Math.max(r.from, r.to - 1)).number;
        for (let n = line.number; n <= last; n++) {
            const row = s.doc.line(n), pos = Math.min(row.to, row.from + b.indent.length);
            if (key === "Tab") edits.push({ from: pos, insert: (row.length ? "" : b.indent) + unit });
            else {
                const spaces = space(row.text.slice(b.indent.length));
                const count = spaces.startsWith("\t") ? 1 : Math.min(unit.length, spaces.split("\t")[0].length);
                if (count) edits.push({ from: pos, to: pos + count });
            }
        }
        if (edits.length) view.dispatch({ changes: edits, userEvent: "input.tybi" });
        return true;
    };
}

function codeFrameExtension() {
    const keys = ["Mod-a", "Tab", "Shift-Tab", "Home", "Backspace", "Delete", "Enter"];
    return [layout, Prec.highest(keymap.of(keys.map(key => ({ key, run: frameKey(key) })))),
        Prec.highest(EditorView.domEventHandlers({
            copy(event, view) {
                const s = view.state, b = selectedFrame(s), r = s.selection.main;
                if (!b || r.empty || !event.clipboardData) return false;
                const text = s.doc.sliceString(r.from, r.to).split("\n")
                    .map((t, i) => i && t.startsWith(b.indent) ? t.slice(b.indent.length) : t).join("\n");
                event.clipboardData.setData("text/plain", text);
                event.preventDefault();
                return true;
            }
        }))];
}
