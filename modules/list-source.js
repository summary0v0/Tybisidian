// The Markdown continuation indent and the screen width of a list marker
// are different. Keep the whitespace editable and size only its outer span.
function listSourceDecorations(state) {
    const { doc } = state, live = liveParagraphs(state), marks = [];
    const markRows = (first, last, indent, owner) => {
        const anchor = doc.line(owner.number).from + owner.prefix.length;
        const prefix = Decoration.mark({ class: "tybi-source-indent",
            attributes: { "data-tybi-owner": String(anchor) } });
        for (let n = first; n <= last; n++) {
            const line = doc.line(n);
            if (line.text.startsWith(indent)) marks.push(prefix.range(line.from, line.from + indent.length));
        }
    };
    for (const table of listTables(doc)) {
        if (!live || editingTable(state, table)) markRows(table.first, table.last, table.indent, table.owner);
    }
    for (const block of fencedBlocks(doc)) {
        if (!block.owner?.number || !block.indent || isOpenFence(state, block)) continue;
        // Ordinary live-preview code already has its own frame and indentation.
        if (live && !/^mermaid\b/i.test(block.info)) continue;
        markRows(block.start, block.end, block.indent, block.owner);
    }
    return Decoration.set(marks, true);
}

function measureSourceRows(view, results) {
    const anchors = new Map(), scale = view.scaleX || 1;
    for (const prefix of view.contentDOM.querySelectorAll(":scope > .cm-line .tybi-source-indent")) {
        const row = prefix.closest(".cm-line");
        if (row.parentElement !== view.contentDOM || row.nextElementSibling?.matches(".cm-lang-mermaid")) continue;
        const anchor = Number(prefix.dataset.tybiOwner);
        if (!anchors.has(anchor)) anchors.set(anchor, view.coordsAtPos(anchor, 1)?.left);
        const rect = row.getBoundingClientRect(), x = anchors.get(anchor);
        if (!(x > rect.left && x < rect.right)) continue;
        // CodeMirror measures the same caret from either side of a boundary.
        // Fit the last tab too, otherwise Left and Right land at different x.
        const parts = prefix.querySelectorAll(".cm-indent, .cm-indent-spacing");
        const last = parts[parts.length - 1]?.getBoundingClientRect();
        const tail = last && x > last.left ? (x - last.left) / scale + "px" : "";
        results.push({ block: row, indent: (x - rect.left) / scale + "px", tail });
    }
}
