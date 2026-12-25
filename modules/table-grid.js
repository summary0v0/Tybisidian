// The header is row zero. Keep the Markdown separator independent so that
// moving a row never moves it, and moving a column carries its alignment.
function gridFromTable(table) {
    const divider = listTableCells({ text: table.source.split("\n", 2)[1], from: 0 }, "");
    return {
        rows: table.rows.map(row => row.map(cell => cell.value)),
        align: divider.map(cell => cell.value)
    };
}

function gridEscape(value) {
    return String(value ?? "").replace(/\r\n?|\n/g, "<br>").replace(/\\+\|?|\|/g,
        run => run.endsWith("|") && run.length % 2 ? "\\" + run : run);
}

function gridMarkdown(grid, table) {
    const original = table.source.split("\n");
    const lines = [grid.rows[0], grid.align, ...grid.rows.slice(1)];
    return lines.map((values, i) => {
        const text = original[i];
        const cells = text && listTableCells({ text, from: 0 }, "");
        const safe = values.map(gridEscape);
        // Patch only the text spans when possible. In particular, don't lose
        // alignment padding, escaped pipes or optional outer pipes on edit.
        if (cells && cells.length === safe.length) {
            let end = 0, line = "";
            for (let j = 0; j < cells.length; j++) {
                line += text.slice(end, cells[j].from) + safe[j];
                end = cells[j].to;
            }
            line += text.slice(end);
            if (line === text) return table.indent + line;
            // An empty edge cell, list marker or trailing backslash may turn
            // a previously valid compact row into ambiguous Markdown.
            if (!/^(?:\s|(?:[-*+]|#{1,6}|\d+[.)])\s|[<>]|~{3}|\x60{3})/.test(line)) {
                const check = listTableCells({ text: line, from: 0 }, "");
                if (check?.length === safe.length && check.every((cell, j) => cell.value === safe[j].trim()))
                    return table.indent + line;
            }
        }
        return table.indent + "| " + safe.join(" | ") + " |";
    }).join("\n");
}

function gridValidRect(grid, rect) {
    if (!rect) return false;
    const { top, bottom, left, right } = rect;
    return [top, bottom, left, right].every(Number.isInteger) &&
        0 <= top && top <= bottom && bottom < grid.rows.length &&
        0 <= left && left <= right && right < grid.align.length;
}

function gridAction(grid, action, rect) {
    if (!gridValidRect(grid, rect)) return null;
    const next = { ...rect };
    const { rows, align } = grid;
    const { top, bottom, left, right } = rect;
    if (action === "clear") {
        for (let r = top; r <= bottom; r++) rows[r].fill("", left, right + 1);
    } else if (action === "align-left" || action === "align-center" || action === "align-right") {
        for (let c = left; c <= right; c++) {
            const rule = align[c].replace(/:/g, "");
            align[c] = (action === "align-right" ? "" : ":") + rule + (action === "align-left" ? "" : ":");
        }
    } else if (action === "row-above" || action === "row-below") {
        const at = action === "row-above" ? top : bottom + 1;
        rows.splice(at, 0, Array(align.length).fill(""));
        next.top = next.bottom = at;
    } else if (action === "column-left" || action === "column-right") {
        const at = action === "column-left" ? left : right + 1;
        for (const row of rows) row.splice(at, 0, "");
        align.splice(at, 0, "---");
        next.left = next.right = at;
    } else if (action === "delete-rows") {
        const count = bottom - top + 1;
        if (count === rows.length) return null;
        rows.splice(top, count);
        next.top = next.bottom = Math.min(top, rows.length - 1);
    } else if (action === "delete-columns") {
        const count = right - left + 1;
        if (count === align.length) return null;
        for (const row of rows) row.splice(left, count);
        align.splice(left, count);
        next.left = next.right = Math.min(left, align.length - 1);
    } else if (action === "move-up" || action === "move-down") {
        const up = action === "move-up", at = up ? top - 1 : bottom + 1;
        if (at < 0 || at >= rows.length) return null;
        // Move the adjacent row past the entire selection.
        const [other] = rows.splice(at, 1);
        rows.splice(up ? bottom : top, 0, other);
        next.top += up ? -1 : 1;
        next.bottom += up ? -1 : 1;
    } else if (action === "move-left" || action === "move-right") {
        const before = action === "move-left", at = before ? left - 1 : right + 1;
        if (at < 0 || at >= align.length) return null;
        for (const row of [align, ...rows]) {
            const [other] = row.splice(at, 1);
            row.splice(before ? right : left, 0, other);
        }
        next.left += before ? -1 : 1;
        next.right += before ? -1 : 1;
    } else return null;
    return next;
}

function gridPaste(grid, row, col, values) {
    if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0 ||
        row > grid.rows.length || col > grid.align.length || !Array.isArray(values) ||
        !values.length || !values.every(Array.isArray)) return null;
    const width = values.reduce((max, items) => Math.max(max, items.length), 0);
    if (!width) return null;
    const bottom = row + values.length - 1, right = col + width - 1;
    if (right >= grid.align.length) {
        while (grid.align.length <= right) grid.align.push("---");
        for (const cells of grid.rows) while (cells.length <= right) cells.push("");
    }
    while (grid.rows.length <= bottom) grid.rows.push(Array(grid.align.length).fill(""));
    values.forEach((items, i) => items.forEach((value, j) => {
        grid.rows[row + i][col + j] = gridEscape(value);
    }));
    return { top: row, bottom, left: col, right };
}

// Excel's plain-text clipboard uses tabs, quoted multiline fields and a
// terminal CRLF. A trailing tab is an empty cell, not an end-of-row marker.
function gridClipboard(text) {
    const source = text.replace(/\r\n?/g, "\n");
    const field = /"((?:[^"]|"")*)"(?=\t|\n|$)|([^\t\n]*)/y;
    const rows = [[]];
    let pos = 0;
    while (pos <= source.length) {
        field.lastIndex = pos;
        const hit = field.exec(source);
        const value = hit[1] == null ? hit[2] : hit[1].replace(/""/g, '"');
        rows[rows.length - 1].push(gridEscape(value));
        pos = field.lastIndex + 1;
        if (source[pos - 1] === "\n") {
            if (pos === source.length) break;
            rows.push([]);
        }
    }
    return rows;
}

function gridCopy(grid, rect) {
    if (!gridValidRect(grid, rect)) return "";
    const { top, bottom, left, right } = rect;
    return grid.rows.slice(top, bottom + 1).map(row =>
        row.slice(left, right + 1).map(value => {
            const text = value.replace(/\\\|/g, "|").replace(/<br\s*\/?>/gi, "\n");
            return /["\t\n\r]/.test(text) || (!text && left === right)
                ? '"' + text.replace(/"/g, '""') + '"' : text;
        }).join("\t")
    ).join("\r\n");
}
