# typodian

**typodian brings Typora-style editing to Obsidian Live Preview.** Click a table cell to edit it, or click a Mermaid diagram to open its code directly above the live preview. Inside a list, typodian keeps each block aligned with its list item and preserves the Markdown indentation.

**typodian 让 Obsidian 的实时预览更像 Typora。** 点击单元格就能改表格，点击 Mermaid 图就能在图上方编辑代码、在下方实时看效果。即使在嵌套列表里，表格和代码块也会自动对齐所属列表项的正文，编辑时无需逐行调整缩进。

[Install in Obsidian](https://community.obsidian.md/plugins/tybisidian) · [简体中文使用说明](#简体中文)

The interface follows your Obsidian language setting and supports English and Simplified Chinese. 界面跟随 Obsidian 的语言设置，支持英语和简体中文。

## Try it

Paste the following example into a note, switch to **Live Preview**, then click a cell or the diagram.

````markdown
- Plan the next release
  - Check the builds

    | Platform | Status |
    | --- | --- |
    | Desktop | Ready |
    | Mobile | Pending |
  - Review the workflow

    ```mermaid
    flowchart LR
      A[Draft] --> B[Review]
      B --> C[Release]
    ```
````

### Tables

- Right-click a list item and choose **Insert table**. The table follows the item's text column. Hover over the table to insert or remove rows and columns and change alignment.
- In a list table, click a cell to edit it. Press **Tab** or **Shift+Tab** to move across cells. Tab in the final cell adds a row. **Shift+Enter** adds a line break. **Esc** discards the pending cell edit.
- Drag across cells to select a rectangle. Copy it to a spreadsheet, or paste a tab-separated range to expand the table. Pasting a multi-column spreadsheet table on a blank line can create a new table.
- Use the code icon for the Markdown of a list table. Ordinary tables keep the built-in table editor. The browser calculates column widths from content and available space.

### Code and diagrams

Click a fenced code block or Mermaid diagram to open a dedicated code editor. Indent, select all, paste and undo inside the block. Edit the language in the field below the code. Mermaid updates below the editor as you type. Changes are written to the note while you edit. Click outside or press **Esc** to close.

### List guides and diagrams

In Live Preview, images on indented continuation lines keep the guide below the list bullet. Lists, images, code blocks, tables and Mermaid diagrams share the theme’s guide width, rounded to the nearest screen pixel. Diagrams are centered in Live Preview and Reading view. No separate CSS snippet is needed.

### Spacing

Click the upper half of a paragraph gap to move to the preceding paragraph, or the lower half to move to the following one. Settings let you adjust paragraph spacing, table layout and list block handling independently.

## Install

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/summary0v0/Tybisidian/releases/latest).
2. Put the three files in `.obsidian/plugins/tybisidian/` inside your vault.
3. Reload Obsidian, enable **typodian** in Community plugins, and use Live Preview.

The plugin is designed for unordered lists. Use Source mode for unusual Markdown, unfinished fences or tables with inconsistent column counts. The native table toolbar depends on Obsidian's editor internals and may vary by version. Desktop testing used Windows. Mobile interaction has not been verified.

## Privacy

typodian edits the open document and saves its preferences in the standard plugin settings file. It sends no analytics, requires no API keys and makes no network requests of its own. It uses Obsidian's Markdown renderer, so links, embeds and third-party renderers follow your existing vault settings.

## Development

Use Node.js 20 or newer. No package installation is needed.

```sh
node build.cjs
node --check main.js
node --test tests/editor.test.cjs
```

The build combines the modules in a fixed order. Obsidian provides the editor libraries at runtime. Install the three release files in a separate test vault to exercise the example above.

## 简体中文

在 Obsidian 社区插件中搜索 typodian，安装并启用后切换到实时预览。想直接修改 Markdown 时，仍可切换到源码模式。

- 右键单击列表项，选择「插入表格」。悬停显示行列操作和对齐工具。拖选多个单元格后可与电子表格互相复制粘贴。末格按 Tab 新增一行，Shift+Enter 在格内换行。
- 实时预览中，列表内的图片保留原有缩进，图片、表格、代码块和 Mermaid 图的引导线与列表同宽。实时预览和阅读视图中的 Mermaid 图自动居中，无需另装 CSS 片段。
- 点击代码块或图表，在独立编辑区里输入。下方可修改语言，Mermaid 图随输入更新。更改实时写入笔记，按 Esc 或点击外部收起。
- 点击段间留白的上半部或下半部可分别定位到前段末尾或后段开头。列宽随内容和窗口自动调整，不添加额外标记。
- 手动安装时，从[最新版本](https://github.com/summary0v0/Tybisidian/releases/latest)下载三个发布文件，放入库内的 `.obsidian/plugins/tybisidian/` 目录，重载 Obsidian 后启用插件。

## License and credits

[MIT](./LICENSE). Paragraph spacing and table styling draw on ParaFlow by flovst. typodian runs independently.
