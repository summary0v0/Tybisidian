// Use the rendered heading/table boundaries for adjacent blocks (styles.css).
// Only blank runs need source positions. Keep the underlying newlines intact.
const { syntaxTree: paragraphTree } = require("@codemirror/language");
const { StateField } = require("@codemirror/state");

const gap = Decoration.line({ class: "tybi-paragraph-gap", part: "whole" });
const upperGap = Decoration.line({ class: "tybi-paragraph-gap tybi-half-gap", part: "upper" });
const lowerGap = Decoration.line({ class: "tybi-paragraph-gap tybi-half-gap", part: "lower" });

function liveParagraphs(state) {
    return !editorLivePreviewField || state.field(editorLivePreviewField, false) === true;
}

function paragraphGaps(state) {
    if (!liveParagraphs(state)) return Decoration.none;
    const { doc } = state;
    const tree = paragraphTree(state);
    const protectedAt = (pos, side) => {
        for (let node = tree.resolveInner(pos, side); node; node = node.parent) {
            if (/codeblock|fencedcode|frontmatter|mathblock|htmlblock|callout/i.test(node.name)) return true;
        }
        return false;
    };
    const rows = [];
    let block = null, previous = 0, n = 0;
    for (const raw of doc.iterLines()) {
        n++;
        const text = raw.trim();
        if (block) {
            if (block.test(text)) block = null;
            continue;
        }
        if (!text) continue;
        // The syntax tree may still be incomplete outside the viewport.
        const fence = /^(?:[-+*]\s+|\d+[.)]\s+)?(`{3,}|~{3,})/.exec(text);
        if (n === 1 && text === "---") block = /^(?:---|\.\.\.)$/;
        else if (fence) block = new RegExp("^" + fence[1][0] + "{" + fence[1].length + ",}$");
        else if (text === "$$") block = /^\$\$$/;
        else if (text === "\\[") block = /^\\\]$/;
        else if (text.startsWith("<!--") && !text.includes("-->")) block = /-->/;
        if (block || /^(?: {4}|\t| {0,3}(?:<|!\[|\$\$|\\[\[\]]|(?:[-*_]\s*){3,}$|=+\s*$))/.test(raw)) {
            previous = 0;
            continue;
        }
        if (previous && n > previous + 1 && !protectedAt(doc.line(previous).to, -1) &&
            !protectedAt(doc.line(n).from, 1)) {
            // Odd runs alternate gaps and full empty paragraphs. For an even
            // run share its last gap across two source lines.
            for (let i = previous + 1; i < n; i += 2) {
                if (i + 2 === n) {
                    rows.push(upperGap.range(doc.line(i).from), lowerGap.range(doc.line(i + 1).from));
                } else {
                    rows.push(gap.range(doc.line(i).from));
                }
            }
        }
        previous = n;
    }
    return Decoration.set(rows);
}

// Rendering and pointer selection must agree on which lines are empty paragraphs.
const paragraphRows = StateField.define({
    create: paragraphGaps,
    update(rows, tr) {
        return tr.docChanged || liveParagraphs(tr.startState) !== liveParagraphs(tr.state)
            ? paragraphGaps(tr.state) : rows;
    },
    provide: field => EditorView.decorations.from(field)
});

function paragraphSpacingExtension() {
    return [
        EditorView.editorAttributes.of({ class: "tybi-spacing" }),
        paragraphRows,
        paragraphPointerExtension()
    ];
}
