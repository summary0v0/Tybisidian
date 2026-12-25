// Closed fences only. The opener, closer and each line's actual list prefix
// stay separate from the text presented to the embedded editor.
const fenceDocuments = new WeakMap();
function fencedBlocks(doc) {
    if (!fenceDocuments.has(doc)) {
        const blocks = [];
        openBefore(doc, doc.lines + 1, (block, end) => blocks.push({ ...block, end }));
        fenceDocuments.set(doc, blocks);
    }
    return fenceDocuments.get(doc);
}

function fenceContent(doc, block) {
    const first = doc.line(block.start), last = doc.line(block.end);
    const head = first.text, tail = last.text;
    const offset = head.indexOf(block.run);
    const prefix = head.slice(0, offset);
    const suffix = head.slice(offset + block.run.length);
    const column = width(block.indent);
    const rows = [];
    for (let n = block.start + 1; n < block.end; n++) {
        const raw = doc.line(n).text;
        // A tab can straddle the final two spaces in the fence indent.
        let pos = 0, col = 0;
        while (col < column && pos < raw.length) {
            if (raw[pos] === "\t") col += 4 - col % 4;
            else if (raw[pos] === " ") col++;
            else break;
            pos++;
        }
        rows.push({ raw, prefix: raw.slice(0, pos), text: raw.slice(pos) });
    }
    const body = rows.map(r => r.text).join("\n");
    const filled = rows.filter(r => r.text.trim());
    const indent = filled.length && width(filled[0].prefix) >= column &&
        filled.every(r => r.prefix === filled[0].prefix) ? filled[0].prefix : block.indent;
    return { first, last, rows, body, indent, head, tail, prefix, suffix,
        language: block.info, run: block.run, owner: block.owner };
}

function writeFence(model, body, language) {
    const { rows, prefix, suffix, run, indent } = model;
    let head = model.head, tail = model.tail;
    if (language !== model.language) {
        const lead = space(suffix), trail = suffix.trim() ? /[ \t]*$/.exec(suffix)[0] : "";
        head = prefix + run + lead + language + trail;
    }
    if (body === model.body && !rows.length) return head + "\n" + tail;
    const lines = body.split("\n");
    let left = 0, right = 0, length = run.length;
    while (left < lines.length && lines[left] === rows[left]?.text) left++;
    while (right < lines.length - left && lines[lines.length - 1 - right] === rows[rows.length - 1 - right]?.text) right++;
    const contents = lines.map((text, i) => {
        const trim = text.trim();
        if (trim.startsWith(run) && trim === run[0].repeat(trim.length)) length = Math.max(length, trim.length + 1);
        if (i < left) return rows[i].raw;
        if (i >= lines.length - right) return rows[rows.length - lines.length + i].raw;
        if (lines.length === rows.length && text === rows[i].text) return rows[i].raw;
        const old = lines.length === rows.length && rows[i];
        return (old && width(old.prefix) >= width(model.prefix) ? old.prefix : indent) + text;
    });
    // A pasted example containing a literal closing fence must stay inside.
    if (length > run.length) {
        const longer = run[0].repeat(length);
        head = head.replace(run, longer);
        if (tail.trim().length < length) tail = tail.replace(tail.trim(), longer);
    }
    return head + "\n" + contents.join("\n") + "\n" + tail;
}
