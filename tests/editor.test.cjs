const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const file = name => fs.readFileSync(path.join(__dirname, "../modules", name + ".js"), "utf8");
const ctx = { width: s => [...s].reduce((n,c) => c === "\t" ? n + 4 - n % 4 : n + 1, 0),
    space: text => /^[ \t]*/.exec(text)[0] };
vm.runInNewContext(file("list-tables").split("function listTableCells")[1]
    .replace(/^\(line, indent\)/, "function listTableCells(line, indent)").split("function listTables")[0]
    + file("table-grid") + "\n" + file("fence-content"), ctx);

function parse(source) {
    const rows = source.split("\n").filter((_, i) => i !== 1).map(text => ctx.listTableCells({text, from:0}, ""));
    return { rows, source, indent:"\t\t" };
}

test("editing one cell preserves sibling cells and alignment", () => {
    const t = parse("| A  | B |\n| :--- | ---: |\n| x | y |");
    const g = ctx.gridFromTable(t);
    g.rows[1][0] = "one|two";
    assert.equal(ctx.gridMarkdown(g, t), "\t\t| A  | B |\n\t\t| :--- | ---: |\n\t\t| one\\|two | y |");
});

test("quoted spreadsheet fields expand the table and protect pipes", () => {
    const g = ctx.gridFromTable(parse("| X |\n| --- |\n| y |"));
    const values = ctx.gridClipboard('a\tb\r\n"c\nd"\te|f\r\n');
    const area = ctx.gridPaste(g, 1, 0, values);
    assert.equal(g.rows.length, 3);
    assert.equal(g.rows[2][0], "c<br>d");
    assert.equal(g.rows[2][1], "e\\|f");
    assert.equal(ctx.gridAction(g, "delete-columns", area), null);
});

test("a mixed tab and space prefix round-trips without losing inner indentation", () => {
    const text = "\t\t  ```mermaid\n\t\t\tflowchart TD\n\t\t\t   A --> B\n\t\t  ```";
    const doc = {line: n => ({text: text.split("\n")[n-1]})};
    const m = ctx.fenceContent(doc, {start:1,end:4,indent:"\t\t  ",run:"```",info:"mermaid"});
    assert.equal(m.body, "flowchart TD\n   A --> B");
    assert.equal(ctx.writeFence(m,m.body,m.language), text);
    assert.equal(ctx.writeFence(m,m.body+"\n   B --> C",m.language), text.replace("A --> B","A --> B\n\t\t\t   B --> C"));
});
