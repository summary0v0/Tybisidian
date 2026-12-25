const { PluginSettingTab, Setting, Notice } = require("obsidian");

class TybisidianSettings extends PluginSettingTab {
    constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    display() {
        const { containerEl, plugin } = this;
        containerEl.empty();
        const addToggle = (key, name, description) => new Setting(containerEl)
            .setName(name)
            .setDesc(description)
            .addToggle(toggle => toggle
                .setValue(plugin.settings[key])
                .onChange(async enabled => {
                    toggle.setDisabled(true);
                    try {
                        const next = { ...plugin.settings, [key]: enabled };
                        await plugin.saveData(next);
                        plugin.settings = next;
                        plugin.configureLayout();
                        this.app.workspace.updateOptions();
                    } catch (error) {
                        toggle.setValue(plugin.settings[key]);
                        console.error("tybisidian", error);
                        new Notice(name + labelForUI(" could not be updated. Reload " + plugin.manifest.name + ".", "设置未能完成更新，请重新加载 " + plugin.manifest.name + "。"));
                    } finally {
                        toggle.setDisabled(false);
                    }
                }));
        addToggle("paragraphSpacing", labelForUI("Paragraph spacing", "段落 & 换行"),
            labelForUI("Adjust spacing in Live Preview. Click the top or bottom half of a gap to place the cursor in the adjacent paragraph.", "实时预览中统一标题、正文和表格的间距。点击段间留白的上半部定位到上段末尾，下半部定位到下段开头。独立空段落仍可编辑。"));
        addToggle("tableStyle", labelForUI("Table layout", "表格样式"),
            labelForUI("Show a toolbar on hover and fit columns to the content and available space.", "表格悬停时显示工具栏。列宽随内容和窗口宽度自动调整，无需保存列宽数据。"));
        addToggle("listBlocks", labelForUI("Tables and diagrams in lists", "列表中的表格与图表"),
            labelForUI("Align tables and diagrams with list text. Drag to select a range. Press Tab in the last cell to add a row.", "表格与 Mermaid 图跟随列表缩进。点击编辑单元格，拖选后可复制、粘贴 Excel 区域。末格按 Tab 自动加行。"));
    }
}
