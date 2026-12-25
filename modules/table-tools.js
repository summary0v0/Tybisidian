const { Menu } = require("obsidian");
const tableCommands = {
    "row-above": [labelForUI("Insert row above", "在上方插入行"), "panel-top-close"],
    "row-below": [labelForUI("Insert row below", "在下方插入行"), "panel-bottom-close"],
    "column-left": [labelForUI("Insert column left", "在左侧插入列"), "panel-left-close"],
    "column-right": [labelForUI("Insert column right", "在右侧插入列"), "panel-right-close"],
    "delete-rows": [labelForUI("Delete selected rows", "删除所选行"), "minus"],
    "delete-columns": [labelForUI("Delete selected columns", "删除所选列"), "minus"],
    "align-left": [labelForUI("Align left", "左对齐"), "align-left"],
    "align-center": [labelForUI("Align center", "居中对齐"), "align-center"],
    "align-right": [labelForUI("Align right", "右对齐"), "align-right"],
    "move-up": [labelForUI("Move rows up", "上移行"), "arrow-up"],
    "move-down": [labelForUI("Move rows down", "下移行"), "arrow-down"],
    "move-left": [labelForUI("Move columns left", "左移列"), "arrow-left"],
    "move-right": [labelForUI("Move columns right", "右移列"), "arrow-right"],
    "clear": [labelForUI("Clear selection", "清空所选内容"), "eraser"],
    "source": [labelForUI("Edit table source", "编辑表格源码"), "code-2"],
    "more": [labelForUI("More table actions", "更多表格操作"), "more-horizontal"]
};

function cellRect(row, col) { return { top: row, bottom: row, left: col, right: col }; }
function gridBounds(anchor, head) {
    return { top: Math.min(anchor.top, head.top), bottom: Math.max(anchor.top, head.top),
        left: Math.min(anchor.left, head.left), right: Math.max(anchor.left, head.left) };
}

function tableIcon(button, action) {
    if (!["row-below", "column-right", "delete-rows", "delete-columns"].includes(action))
        return setIcon(button, tableCommands[action][1]);
    const columns = action.includes("column");
    const plus = !action.startsWith("delete");
    const line = columns ? "M9 4v16" : "M3 12h10";
    const icon = button.createSvg("svg", { attr: { viewBox: "0 0 24 24", fill: "none",
        stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round" } });
    icon.createSvg("rect", { attr: { x: "2", y: "4", width: "12", height: "16", rx: "2" } });
    icon.createSvg("path", { attr: { d: line + "M16 12h7" + (plus ? "M19.5 8.5v7" : "") } });
}

// The toolbar lives outside the horizontally scrolling table so it never
// clips the last column, shifts the document, or changes the content width.
function tableTools(root, table, api) {
    const doc = root.ownerDocument, win = doc.defaultView;
    const controller = new win.AbortController(), opts = { signal: controller.signal };
    const bar = doc.createElement("div");
    bar.className = "tybi-grid-bar";
    bar.role = "toolbar";
    bar.setAttribute("aria-label", labelForUI("Table actions", "表格操作"));
    const count = bar.createSpan({ cls: "tybi-grid-count" });
    const controls = new Map();
    const groups = [["row-below", "delete-rows"], ["column-right", "delete-columns"],
        ["align-left", "align-center", "align-right"], api.supports("source") ? ["source", "more"] : ["more"]];
    for (const group of groups) {
        const section = bar.createDiv({ cls: "tybi-grid-group" });
        for (const action of group) {
            const label = tableCommands[action][0];
            const el = section.createEl("button", { cls: "clickable-icon", attr: {
                type: "button", "aria-label": label, "data-action": action } });
            tableIcon(el, action);
            controls.set(action, el);
            el.addEventListener("mousedown", e => e.preventDefault());
            el.addEventListener("click", e => {
                e.stopPropagation();
                if (action === "more") menu(e);
                else api.run(action);
            });
        }
    }
    function menu(e) {
        e.preventDefault();
        e.stopPropagation();
        const popup = new Menu();
        for (const actions of [["row-above", "row-below", "column-left", "column-right"],
            ["move-up", "move-down", "move-left", "move-right"],
            ["align-left", "align-center", "align-right"],
            ["clear", "delete-rows", "delete-columns"]]) {
            const items = actions.filter(a => api.supports(a));
            if (!items.length) continue;
            if (actions[0] !== "row-above") popup.addSeparator();
            for (const action of items) {
                const [label, icon] = tableCommands[action];
                popup.addItem(i => i.setTitle(label).setIcon(icon).setDisabled(!api.allowed(action))
                    .onClick(() => api.run(action)));
            }
        }
        if (typeof popup.onHide === "function") {
            api.menuOpen = true;
            popup.onHide(() => {
                api.menuOpen = false;
                if (root.isConnected && api.selection() && api.input) api.input.focus({ preventScroll: true });
            });
        }
        popup.showAtMouseEvent(e);
    }
    const scroll = root.closest(".cm-scroller");
    let timer, visible = false;
    function hide() {
        win.clearTimeout(timer);
        visible = false;
        bar.remove();
        scroll?.removeEventListener("scroll", place);
        win.removeEventListener("resize", place);
    }
    function place() {
        if (!visible || !root.isConnected) return hide();
        const bounds = root.getBoundingClientRect(), rect = table.getBoundingClientRect();
        const clip = scroll?.getBoundingClientRect();
        if (clip && (rect.bottom < clip.top || rect.top > clip.bottom)) return hide();
        const x = Math.min(rect.right, bounds.right, win.innerWidth - 6) - bar.offsetWidth;
        const y = Math.max(4, (clip?.top || 0) + 2, rect.top - bar.offsetHeight - 2);
        bar.style.left = Math.max(6, x) + "px";
        bar.style.top = y + "px";
    }
    function update() {
        const selected = api.selection(), rows = table.rows.length, cols = table.rows[0].cells.length;
        const multi = selected && (selected.top !== selected.bottom || selected.left !== selected.right);
        count.textContent = multi ? (selected.bottom - selected.top + 1) + " × " + (selected.right - selected.left + 1)
            : rows + " × " + cols;
        count.title = multi ? labelForUI("Selected rows × columns", "已选行数 × 列数") : labelForUI("Rows × columns", "表格行数 × 列数");
        for (const [action, button] of controls) {
            button.disabled = action !== "more" && !api.allowed(action);
            if (action.startsWith("align-")) button.classList.toggle("is-active",
                !!selected && api.alignment(selected.left) === action.slice(6));
        }
        if (visible) place();
    }
    function show() {
        win.clearTimeout(timer);
        if (api.readonly()) return;
        if (!visible) {
            visible = true;
            doc.body.appendChild(bar);
            scroll?.addEventListener("scroll", place, { passive: true });
            win.addEventListener("resize", place);
        }
        update();
    }
    function leave() {
        win.clearTimeout(timer);
        timer = win.setTimeout(() => {
            if (!root.matches(":hover") && !bar.matches(":hover") && !root.contains(doc.activeElement)) hide();
        }, 160);
    }
    for (const el of [root, bar]) {
        el.addEventListener("mouseenter", show, opts);
        el.addEventListener("mouseleave", leave, opts);
        el.addEventListener("focusin", show, opts);
        el.addEventListener("focusout", leave, opts);
    }
    return { update, menu, bar, destroy() { controller.abort(); hide(); } };
}
