// Chromium rounds borders down to device pixels but gradients keep the CSS width.
// Supply the window's pixel size so both paths can round to the nearest pixel.
function registerGuideScale(plugin) {
    const windows = new Map();
    const attach = win => {
        if (!win || windows.has(win)) return;
        const style = win.document.body.style;
        const update = () => {
            const pixel = 1 / (win.devicePixelRatio || 1) + "px";
            if (style.getPropertyValue("--tybi-device-pixel") !== pixel)
                style.setProperty("--tybi-device-pixel", pixel);
        };
        update();
        win.addEventListener("resize", update);
        windows.set(win, () => {
            win.removeEventListener("resize", update);
            style.removeProperty("--tybi-device-pixel");
            windows.delete(win);
        });
    };
    const workspace = plugin.app.workspace;
    attach(workspace.containerEl.ownerDocument.defaultView);
    workspace.iterateAllLeaves(leaf => attach(leaf.view.containerEl.ownerDocument.defaultView));
    plugin.registerEvent(workspace.on("window-open", (_, win) => attach(win)));
    plugin.registerEvent(workspace.on("window-close", (_, win) => windows.get(win)?.()));
    plugin.register(() => windows.forEach(detach => detach()));
}

function guideGradient(left, thickness, color) {
    const start = left + "px";
    const end = "calc(" + start + " + var(--tybi-guide-width, " + thickness + "px))";
    return "linear-gradient(to right, transparent " + start + ", " + color +
        " " + start + " " + end + ", transparent " + end + ")";
}

// A frame hides its whitespace, so it uses the owner for both the ancestor
// indents and the bullet. Tables and diagrams retain their own native prefix.
function listGuideImage(prefix, row, origin, scale, limit = Infinity) {
    const win = prefix.ownerDocument.defaultView;
    const guides = [], positions = [];
    const addGuide = (left, thickness, color) => {
        if (!thickness || left < 0 || left + thickness > limit || positions.some(pos => Math.abs(pos - left) < 3)) return;
        positions.push(left);
        guides.push(guideGradient(left, thickness, color));
    };
    for (const span of prefix.querySelectorAll(".cm-indent")) {
        const style = win.getComputedStyle(span, "::before");
        const thickness = parseFloat(style.borderInlineEndWidth);
        if (!thickness || style.content === "none" || style.display === "none") continue;
        const left = (span.getBoundingClientRect().left - origin) / scale +
            (parseFloat(style.marginInlineStart) || 0) + (parseFloat(style.width) || 0) -
            (style.boxSizing === "border-box" ? thickness : 0);
        addGuide(left, thickness, style.borderInlineEndColor);
    }
    const bullet = row?.querySelector(".list-bullet")?.getBoundingClientRect();
    if (bullet) {
        const css = win.getComputedStyle(row);
        const thickness = parseFloat(css.getPropertyValue("--indentation-guide-width"));
        addGuide(((bullet.left + bullet.right) / 2 - origin) / scale - thickness / 2,
            thickness, "var(--indentation-guide-color)");
    }
    return guides.join(",") || "none";
}

// Measure native list prefixes. The closest preceding item can be a child of the
// owner, so resolve the parent by Markdown indentation before reading its caret.
function measureListBlock(view, prefix, block) {
    const root = view.contentDOM, doc = view.state.doc;
    const line = doc.lineAt(view.posAtDOM(prefix));
    const owner = block.classList.contains("tybi-list-table")
        ? listTableOwner(doc, line) : parentOf(doc, line, width(space(line.text)));
    if (!owner) return null;
    const rect = prefix.getBoundingClientRect(), scale = view.scaleX || 1;
    const anchor = doc.line(owner.number).from + owner.prefix.length;
    const x = view.coordsAtPos(anchor, 1)?.left;
    const indent = prefix.querySelector(".cm-hmd-list-indent");
    let start = x > rect.left && x < rect.right ? x : indent?.getBoundingClientRect().right;
    if (!(start > rect.left && start < rect.right)) start = rect.left + Math.min(48, rect.width / 4);
    const point = prefix.querySelector(".cm-indent, .cm-indent-spacing") &&
        anchor >= view.viewport.from && anchor <= view.viewport.to ? view.domAtPos(anchor).node : null;
    const row = (point?.nodeType === 1 ? point : point?.parentElement)?.closest(".cm-line");
    const guides = listGuideImage(prefix, row, rect.left, scale);
    return { block, indent: (start - rect.left) / scale + "px", guides };
}

const listBlockLayout = ViewPlugin.define(view => {
    const root = view.contentDOM;
    const measure = {
        read() {
            const results = [];
            measureSourceRows(view, results);
            for (const block of root.querySelectorAll(":scope > .tybi-list-table, :scope > .cm-lang-mermaid, :scope > .tybi-fence-editor")) {
                const prefix = block.previousElementSibling;
                if (!prefix?.matches(".tybi-table-prefix, .tybi-fence-prefix, .HyperMD-codeblock-begin.HyperMD-list-line-nobullet")) continue;
                const result = measureListBlock(view, prefix, block);
                if (result) results.push(result);
            }
            return results;
        },
        write(results) {
            for (const { block, indent, guides, tail } of results) {
                const style = block.style;
                if (style.getPropertyValue("--tybi-list-indent") !== indent)
                    style.setProperty("--tybi-list-indent", indent);
                if (guides && style.getPropertyValue("--tybi-list-guides") !== guides)
                    style.setProperty("--tybi-list-guides", guides);
                if (tail != null && style.getPropertyValue("--tybi-indent-tail") !== tail)
                    style.setProperty("--tybi-indent-tail", tail);
            }
        }
    };
    const refresh = () => view.requestMeasure(measure);
    const observer = new root.ownerDocument.defaultView.ResizeObserver(refresh);
    observer.observe(root);
    refresh();
    return {
        update(u) {
            if (u.docChanged || u.viewportChanged || u.geometryChanged || u.selectionSet ||
                u.startState.field(activeFence, false) !== u.state.field(activeFence, false) ||
                u.transactions.some(tr => tr.reconfigured)) refresh();
        },
        destroy() { observer.disconnect(); }
    };
});

function listBlockExtension(app) {
    const deps = ["doc", "selection", activeFence];
    if (editorLivePreviewField) deps.push(editorLivePreviewField);
    return [
        EditorView.editorAttributes.of({ class: "tybi-list-blocks" }),
        tableInsertionExtension(),
        EditorView.outerDecorations.compute(deps, listSourceDecorations),
        EditorView.decorations.compute(deps, state => listTableDecorations(state, app)),
        listBlockLayout
    ];
}
