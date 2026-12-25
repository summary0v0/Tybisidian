const { StateEffect } = require("@codemirror/state");
const { history, historyKeymap, defaultKeymap, indentWithTab } = require("@codemirror/commands");
const { indentUnit } = require("@codemirror/language");
const { loadPrism } = require("obsidian");
const showFence = StateEffect.define();
const writeEmbedded = Annotation.define();
const prismReady = StateEffect.define();

const activeFence = StateField.define({
    create: () => null,
    update(current, tr) {
        for (const effect of tr.effects) if (effect.is(showFence)) return effect.value;
        if (!current) return null;
        if (tr.reconfigured && !liveParagraphs(tr.state)) return null;
        if (!tr.docChanged) return current;
        if (!tr.annotation(writeEmbedded) && tr.changes.touchesRange(current.from, current.to)) return null;
        return { ...current, from: tr.changes.mapPos(current.from, -1), to: tr.changes.mapPos(current.to, 1) };
    },
    provide: field => EditorView.decorations.from(field, active => {
        if (!active) return Decoration.none;
        const { from, to, widget } = active, prefix = widget.model.prefix;
        const inset = widget.model.owner?.number ? prefix.length : 0;
        const ranges = [];
        if (inset) ranges.push(Decoration.line({ class: "tybi-fence-prefix" }).range(from));
        ranges.push(Decoration.replace({ block: true, widget }).range(from + inset, to));
        return Decoration.set(ranges, true);
    })
});

function isOpenFence(state, block) {
    return state.field(activeFence, false)?.from === state.doc.line(block.start).from;
}

function fenceHighlight(doc, language, prism) {
    const lang = language.toLowerCase().split(/\s/)[0];
    const grammar = prism?.languages?.[lang];
    if (!grammar || typeof grammar !== "object" || doc.length > 100000) return Decoration.none;
    const marks = [];
    let pos = 0;
    try {
        for (const token of prism.tokenize(doc.toString(), grammar)) {
            const end = pos + token.length;
            if (typeof token !== "string" && end > pos) {
                const names = [token.type, ...[token.alias || []].flat()].filter(x => /^[\w-]+$/.test(x));
                marks.push(Decoration.mark({ class: "token " + names.join(" ") }).range(pos, end));
            }
            pos = end;
        }
        return Decoration.set(marks);
    } catch { return Decoration.none; }
}

function fenceNewLine(view) {
    if (view.composing) return false;
    const { state } = view, pos = state.selection.main.from;
    const indent = space(state.sliceDoc(state.doc.lineAt(pos).from, pos));
    view.dispatch(state.replaceSelection("\n" + indent), { userEvent: "input.type", scrollIntoView: true });
    return true;
}

function embeddedExtensions(widget, parent, exit) {
    const colors = StateField.define({
        create: state => fenceHighlight(state.doc, widget.language, widget.prism),
        update: (value, tr) => tr.docChanged || tr.effects.some(e => e.is(prismReady))
            ? fenceHighlight(tr.newDoc, widget.language, widget.prism) : value,
        provide: field => EditorView.decorations.from(field)
    });
    const tab = parent.state.tabSize;
    return [
        colors, history(), EditorState.tabSize.of(tab),
        indentUnit.of(widget.app.vault.getConfig("useTab") ? "\t" : " ".repeat(tab)),
        EditorView.contentAttributes.of({ "aria-label": labelForUI("Edit code", "编辑代码内容"), spellcheck: "false", autocapitalize: "off" }),
        keymap.of([{ key: "Escape", run: exit }, { key: "Enter", run: fenceNewLine }, indentWithTab,
            ...historyKeymap, ...defaultKeymap]),
        EditorView.updateListener.of(update => {
            widget.cursor = update.state.selection.main.head;
            if (update.docChanged) {
                widget.body = update.state.doc.toString();
                widget.updateNote(parent);
                widget.refreshDiagram?.();
            }
        })
    ];
}

class FenceEditorWidget extends WidgetType {
    constructor(app, model, cursor) {
        super();
        this.app = app;
        this.model = model;
        this.language = model.language;
        this.body = model.body;
        this.cursor = cursor;
        this.raw = null;
    }
    updateNote(view) {
        const current = view.state.field(activeFence, false);
        if (current?.widget !== this || view.state.readOnly) return;
        const { from, to } = current, raw = view.state.doc.sliceString(from, to);
        if (raw !== this.raw) return;
        const next = writeFence(this.model, this.body, this.language);
        if (next === raw) return;
        // A minimal change keeps the outer selection, fold state and undo local.
        let left = 0, right = 0;
        while (left < raw.length && raw[left] === next[left]) left++;
        while (right < Math.min(raw.length, next.length) - left &&
            raw[raw.length - 1 - right] === next[next.length - 1 - right]) right++;
        this.raw = next;
        view.dispatch({ changes: { from: from + left, to: to - right, insert: next.slice(left, next.length - right) },
            annotations: writeEmbedded.of(true), userEvent: "input.tybi.fence" });
    }
    toDOM(view) {
        const doc = view.dom.ownerDocument, win = doc.defaultView, root = doc.createElement("div");
        root.className = "tybi-fence-editor";
        const panel = root.createDiv({ cls: "tybi-fence-panel" });
        const source = panel.createDiv({ cls: "tybi-fence-input" });
        const controls = panel.createDiv({ cls: "tybi-fence-controls" });
        const language = controls.createEl("input", { attr: { "aria-label": labelForUI("Code language", "代码语言"),
            placeholder: labelForUI("Language", "语言"), spellcheck: "false", type: "text" } });
        language.value = this.language;
        const done = controls.createEl("button", { cls: "clickable-icon", attr: {
            type: "button", "aria-label": labelForUI("Finish editing (Esc)", "结束编辑 (Esc)") } });
        setIcon(done, "check");
        const output = panel.createDiv({ cls: "tybi-fence-preview markdown-rendered" });
        let disposed = false, timer, component, revision = 0;
        const path = view.state.field(editorInfoField, false)?.file?.path || "";
        const active = () => !disposed && view.state.field(activeFence, false)?.widget === this;
        const exit = (focus = true) => {
            if (!active()) return false;
            const range = view.state.field(activeFence);
            const { doc: text, selection } = view.state;
            const spec = { effects: showFence.of(null) };
            if (selection.main.empty && selection.main.head >= range.from && selection.main.head <= range.to) {
                const after = range.to < text.length ? range.to + 1 : Math.max(0, range.from - 1);
                spec.selection = { anchor: after };
            }
            view.dispatch(spec);
            if (focus) view.focus();
            return true;
        };
        const refresh = this.refreshDiagram = (delay = 180) => {
            win.clearTimeout(timer);
            const version = ++revision;
            output.hidden = !/^mermaid(?:\s|$)/i.test(this.language);
            if (output.hidden) {
                component?.unload();
                component = null;
                output.empty();
                return;
            }
            timer = win.setTimeout(async () => {
                const part = new Component(), stage = doc.createElement("div");
                part.load();
                try {
                    const ticks = "\x60".repeat(Math.max(3, ...Array.from(this.body.matchAll(/^\s*(\x60{3,})/gm), m => m[1].length + 1)));
                    await MarkdownRenderer.render(this.app, ticks + "mermaid\n" + this.body + "\n" + ticks, stage, path, part);
                    if (!active() || version !== revision) return part.unload();
                    component?.unload();
                    component = part;
                    output.replaceChildren(stage);
                } catch (error) {
                    part.unload();
                    if (!active() || version !== revision) return;
                    output.textContent = String(error.message || error);
                }
                view.requestMeasure();
            }, delay);
        };
        this.prism = win.Prism;
        const inner = new EditorView({
            parent: source, root: view.root,
            state: EditorState.create({ doc: this.body, selection: { anchor: this.cursor },
                extensions: embeddedExtensions(this, view, () => exit()) })
        });
        root.tybiEditor = inner;
        if (!this.prism) loadPrism().then(prism => {
            if (!active()) return;
            this.prism = prism;
            inner.dispatch({ effects: prismReady.of(null) });
        });
        // Keep the outer editor's list, table and code keymaps out of this document.
        for (const type of ["keydown", "keyup", "beforeinput", "copy", "cut", "paste", "drop", "contextmenu"])
            root.addEventListener(type, event => event.stopPropagation());
        language.addEventListener("input", () => {
            if (this.model.run[0] === "\x60") language.value = language.value.replace(/\x60/g, "");
            this.language = language.value.trim();
            this.updateNote(view);
            inner.dispatch({ effects: prismReady.of(null) });
            refresh();
        });
        language.addEventListener("keydown", e => {
            if (e.isComposing) return;
            if (e.key === "Enter") { e.preventDefault(); inner.focus(); }
            if (e.key === "Escape") { e.preventDefault(); exit(); }
        });
        done.addEventListener("click", () => exit());
        const outside = e => {
            if (!root.contains(e.target) && !e.target.closest?.(".menu,.suggestion-container,.modal-container"))
                win.requestAnimationFrame(() => exit(false));
        };
        doc.addEventListener("pointerdown", outside, true);
        root.tybiDispose = () => {
            disposed = true;
            doc.removeEventListener("pointerdown", outside, true);
            win.clearTimeout(timer);
            component?.unload();
            inner.destroy();
        };
        refresh(0);
        return root;
    }
    destroy(root) { root.tybiDispose?.(); }
}
