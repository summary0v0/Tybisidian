const { EditorState, Prec, Transaction, countColumn } = require("@codemirror/state");
const { keymap } = require("@codemirror/view");

const ticks = "```";
const marker = /^([ \t]*)([-+*][ \t]+)(.*)$/;
const space = text => /^[ \t]*/.exec(text)[0];
const width = text => countColumn(text, 4);

function item(text) {
    const m = marker.exec(text);
    if (!m) return null;
    const prefix = m[1] + m[2];
    return { prefix, base: width(m[1]), body: m[3],
        indent: m[1] + " ".repeat(width(prefix) - width(m[1])) };
}

// Skip siblings and their continuations, but never cross an unrelated paragraph.
function parentOf(doc, line, column) {
    if (!column) return null;
    let blanks = 0;
    for (let n = line.number - 1; n > 0; n--) {
        const text = doc.line(n).text;
        if (!text.trim()) {
            if (++blanks > 1) break;
            continue;
        }
        blanks = 0;
        if (width(space(text)) >= column) continue;
        const owner = item(text);
        return owner && width(owner.indent) <= column ? { ...owner, number: n } : null;
    }
    return null;
}

// Track the original fence length so that shorter fences inside examples stay literal.
function openBefore(doc, number, onClose) {
    let block = null;
    for (let n = 1; n < number; n++) {
        const text = doc.line(n).text;
        if (block && block.owner && text.trim() && width(space(text)) < width(block.owner.indent)) block = null;
        if (block) {
            const close = /^(`{3,}|~{3,})$/.exec(text.trim());
            if (close && close[1].startsWith(block.run)) {
                onClose?.(block, n);
                block = null;
            }
            continue;
        }
        if (!text.includes(ticks) && !text.includes("~~~")) continue;
        const own = item(text);
        const match = /^(`{3,}|~{3,})(.*)$/.exec(own ? own.body : text.trimStart());
        if (!match || (match[1][0] === "`" && match[2].includes("`"))) continue;
        const indent = space(text);
        const owner = own || parentOf(doc, doc.line(n), width(indent));
        block = { run: match[1], owner, indent: own ? own.indent : indent, start: n, info: match[2].trim() };
    }
    return block;
}

function location(state) {
    const sel = state.selection;
    if (state.readOnly || sel.ranges.length !== 1) return null;
    const line = state.doc.lineAt(sel.main.from);
    if (!/^[ \t]/.test(line.text)) return null;
    const block = openBefore(state.doc, line.number);
    if (!block?.owner || block.run !== ticks || !line.text.startsWith(block.indent)) return null;
    const isEnd = /^`{3,}[ \t]*$/.test(line.text.trimStart());
    return { line, block, isEnd, range: sel.main };
}

// Enter creates an empty sibling. Blocks inserted there belong to the item
// above it. Otherwise resolve the enclosing list from the source indentation.
function continuationOwner(doc, line, own) {
    const previous = own && line.number > 1 && item(doc.line(line.number - 1).text);
    if (previous && previous.base === own.base && previous.body.trim()) return previous;
    return parentOf(doc, line, own ? own.base : width(space(line.text)));
}

function insertBlock(tr, line, own, replace) {
    const doc = tr.startState.doc;
    if (!own && !space(line.text)) return tr;
    if (openBefore(doc, line.number)) return tr;
    const parent = replace && continuationOwner(doc, line, own);
    const owner = parent || own;
    if (!owner) return tr;
    const from = replace ? line.from : line.to;
    const indent = owner.indent;
    const first = replace ? (parent ? indent : own.prefix) : "\n" + indent;
    const head = first + ticks + "\n" + indent;
    return { changes: { from, to: line.to, insert: head + "\n" + indent + ticks },
        selection: { anchor: from + head.length }, userEvent: "input.type", scrollIntoView: true };
}

function filterListCode(tr) {
    const s = tr.startState;
    if (!tr.docChanged || s.readOnly || s.selection.ranges.length !== 1 ||
        tr.isUserEvent("input.type.compose")) return tr;
    const range = s.selection.main;
    const typed = tr.isUserEvent("input.type") || tr.isUserEvent("input.paste");
    if (!typed && tr.annotation(Transaction.userEvent) !== undefined) return tr;
    const edits = [];
    tr.changes.iterChanges((from, to, _a, _b, text) => edits.push({ from, to, text }));
    const line = s.doc.lineAt(range.head);
    const own = item(line.text);
    if (typed && edits.length === 1) {
        const edit = edits[0];
        if (!line.length && edit.from === line.from && edit.to === line.to && edit.text.length) {
            const frame = selectedFrame(s);
            if (frame) {
                const insert = frame.indent + edit.text.toString().split("\n").join("\n" + frame.indent);
                return { changes: { from: edit.from, to: edit.to, insert },
                    selection: { anchor: edit.from + insert.length }, userEvent: tr.annotation(Transaction.userEvent) };
            }
        }
        if (edit.text.lines > 1 && tr.isUserEvent("input.paste")) {
            const ctx = location(s);
            if (!ctx || ctx.isEnd || edit.from !== range.from || edit.to !== range.to ||
                edit.from < ctx.line.from + ctx.block.indent.length ||
                (edit.to > ctx.line.to && !selectedFrame(s))) return tr;
            const insert = edit.text.toString().split("\n").join("\n" + ctx.block.indent);
            return { changes: { from: edit.from, to: edit.to, insert },
                selection: { anchor: edit.from + insert.length }, userEvent: "input.paste", scrollIntoView: true };
        }
        if (!range.empty || edit.text.length > 6 || !/^`{1,6}$/.test(edit.text.toString()) ||
            !/^`{0,5}$/.test(own ? own.body : line.text.trimStart())) return tr;
        const next = tr.newDoc.line(line.number);
        const body = item(next.text)?.body ?? next.text.trimStart();
        if (!/^`{3,6}$/.test(body) || tr.newSelection.main.head < next.to - body.length + 3) return tr;
        return insertBlock(tr, line, own, true);
    }
    if (range.empty && edits.length === 2 && own &&
        edits[0].from === line.from && edits[0].to === line.from && edits[0].text.toString() === ticks + "\n" &&
        edits[1].from === line.to && edits[1].to === line.to && edits[1].text.toString() === "\n" + ticks)
        return insertBlock(tr, line, own, !own.body.trim());
    return tr;
}

function enterListCode(view) {
    if (view.composing || !view.state.selection.main.empty) return false;
    const ctx = location(view.state);
    if (!ctx) return false;
    const { line, block, range, isEnd } = ctx;
    if (range.head < line.from + block.indent.length || (isEnd && range.head !== line.to)) return false;
    const prefix = isEnd ? block.owner.prefix : space(line.text.slice(0, range.head - line.from));
    const insert = "\n" + prefix;
    view.dispatch({ changes: { from: range.head, insert }, selection: { anchor: range.head + insert.length },
        userEvent: "input.type", scrollIntoView: true });
    return true;
}

// Catch the third key before Obsidian's paired-backtick handler. The transaction
// filter also handles text input from virtual keyboards and paste.
function thirdTick(view) {
    const s = view.state;
    if (view.composing || s.readOnly || s.selection.ranges.length !== 1 || !s.selection.main.empty) return false;
    const pos = s.selection.main.head;
    const line = s.doc.lineAt(pos);
    const own = item(line.text);
    const body = own ? own.body : line.text.trimStart();
    if (!/^`{2,4}$/.test(body) || pos !== line.to - body.length + 2) return false;
    const original = { startState: s };
    const plan = insertBlock(original, line, own, true);
    if (plan === original) return false;
    view.dispatch(plan);
    return true;
}

function listCodeExtension() {
    return [EditorState.transactionFilter.of(filterListCode),
        Prec.highest(keymap.of([{ key: "Enter", run: enterListCode }, { key: "`", run: thirdTick }]))];
}
