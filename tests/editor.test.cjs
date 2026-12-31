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

vm.runInNewContext(file("list-blocks").split("function measureListBlock")[0], ctx);

test("guide scale follows zoom independently in each window and cleans up on unload", () => {
    const events = {};
    const createWindow = devicePixelRatio => {
        const props = new Map();
        const style = {
            getPropertyValue: name => props.get(name),
            setProperty: (name, value) => props.set(name, value),
            removeProperty: name => props.delete(name)
        };
        return {
            document: { body: { style } }, devicePixelRatio,
            addEventListener(type, fn) { this[type] = fn; },
            removeEventListener(type, fn) { assert.equal(this[type], fn); delete this[type]; },
            pixel: () => style.getPropertyValue("--tybi-device-pixel")
        };
    };
    const main = createWindow(1.25), popup = createWindow(2);
    const containerEl = { ownerDocument: { defaultView: main } };
    const workspace = { containerEl, iterateAllLeaves: f => f({ view: { containerEl } }),
        on: (name, fn) => { events[name] = fn; } };
    let unload;
    ctx.registerGuideScale({ app: { workspace }, registerEvent() {}, register(fn) { unload = fn; } });
    events["window-open"](null, popup);
    assert.equal(main.pixel(), "0.8px");
    assert.equal(popup.pixel(), "0.5px");
    main.devicePixelRatio = 1.6431677341461182;
    main.resize();
    assert.equal(Math.round(1 / parseFloat(main.pixel())), 2);
    assert.equal(popup.pixel(), "0.5px");
    events["window-close"](null, popup);
    assert.equal(popup.resize, undefined);
    assert.equal(popup.pixel(), undefined);
    unload();
    assert.equal(main.resize, undefined);
    assert.equal(main.pixel(), undefined);
});

test("guide gradients share the CSS width and keep native width as a fallback", () => {
    const guide = ctx.guideGradient(20, 0.608581, "var(--indentation-guide-color)");
    assert.equal(guide.split("calc(20px + var(--tybi-guide-width, 0.608581px))").length, 3);
    assert.ok(guide.includes("var(--indentation-guide-color) 20px"));
});

test("code frames follow the owner column and draw ancestor and bullet guides once", () => {
    const win = { getComputedStyle: el => el.style };
    const root = { style: {}, getBoundingClientRect: () => ({left: 500, right: 1500}) };
    const indent = { style: {borderInlineEndWidth: "1px", marginInlineStart: "20px", width: "1px",
        borderInlineEndColor: "gray"}, getBoundingClientRect: () => ({left: 560}) };
    const owner = { ownerDocument: { defaultView: win }, nodeType: 1, closest: () => owner,
        style: {getPropertyValue: () => "1px"}, getBoundingClientRect: () => ({right: 1440}),
        querySelectorAll: () => [indent], querySelector: () => ({getBoundingClientRect: () => ({left: 625, right: 635})}) };
    const row = {dataset: {tybiAnchor: "42"}, style: {borderLeftWidth: "1px"}};
    let enabled = true;
    const view = {contentDOM: root, viewport: {from: 0, to: 100}, scaleX: 1,
        state: {field: () => ({app: {vault: {getConfig: () => enabled}}})},
        domAtPos: () => ({node: owner}), coordsAtPos: () => ({left: 645})};
    const code = file("code-frame");
    const local = {...ctx, editorInfoField: {}};
    vm.runInNewContext(code.slice(code.indexOf("function measureFrame"), code.indexOf("const layout =")), local);
    const result = local.measureFrame(view, row, win);
    assert.equal(result.x, "145px");
    assert.equal(result.size, "795px");
    assert.equal(result.left, "-146px");
    assert.equal(result.image.split("linear-gradient").length - 1, 2);
    assert.ok(result.image.includes("81px") && result.image.includes("129.5px"));
    const fullTab = {...indent, getBoundingClientRect: () => ({left: 608})};
    owner.querySelectorAll = () => [indent, fullTab];
    assert.equal(local.measureFrame(view, row, win).image.split("linear-gradient").length - 1, 2);
    enabled = false;
    assert.equal(local.measureFrame(view, row, win).image, "none");
});
