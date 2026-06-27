import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { Range } from "@codemirror/state";
import MiningPlugin from "./main";
import { EditModal } from "./EditModal";

class InlineButtonWidget extends WidgetType {
    constructor(private filename: string, private plugin: MiningPlugin) {
        super();
    }

    toDOM(view: EditorView): HTMLElement {
        const btn = document.createElement("button");
        btn.className = "mining-inline-btn";
        btn.title = "编辑录音信息";
        btn.innerHTML = "✏️";
        
        // 阻止 mousedown 和 pointerdown 触发 CodeMirror 默认的选择区/光标移动更新
        // 这样可以确保按钮不会在鼠标按下时就被“卸载”暴露原始语法
        const preventDefaultAndStop = (e: Event) => {
            e.preventDefault();
            e.stopPropagation();
        };
        btn.addEventListener("mousedown", preventDefaultAndStop);
        btn.addEventListener("pointerdown", preventDefaultAndStop);

        btn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            new EditModal(this.plugin.app, this.filename, this.plugin.jsonManager, () => {
                this.plugin.activateView();
            }).open();
        });
        return btn;
    }

    ignoreEvent(): boolean {
        return false;
    }
}

export function buildLivePreviewExtension(plugin: MiningPlugin) {
    return ViewPlugin.fromClass(
        class {
            decorations: DecorationSet;

            constructor(view: EditorView) {
                this.decorations = this.buildDecorations(view);
            }

            update(update: ViewUpdate) {
                if (update.docChanged || update.viewportChanged || update.selectionSet) {
                    this.decorations = this.buildDecorations(update.view);
                }
            }

            buildDecorations(view: EditorView): DecorationSet {
                const builder: Range<Decoration>[] = [];
                const docText = view.state.doc.toString();
                const regex = /`mining:([^`]+\.m4a)`/g;
                let match;

                // Filter matching blocks that overlap with visible ranges to keep rendering ultra-performant
                for (const { from, to } of view.visibleRanges) {
                    const visibleText = docText.slice(from, to);
                    regex.lastIndex = 0;
                    while ((match = regex.exec(visibleText)) !== null) {
                        const start = from + match.index;
                        const end = start + match[0].length;
                        const filename = match[1];

                        // If the cursor is currently inside this code block, do NOT hide/replace it.
                        // This allows the user to edit the text naturally (matching native Obsidian LP behavior).
                        const hasCursorInside = view.state.selection.ranges.some(
                            r => r.from >= start && r.to <= end
                        );
                        if (hasCursorInside) continue;

                        const decoration = Decoration.replace({
                            widget: new InlineButtonWidget(filename, plugin),
                        });
                        builder.push(decoration.range(start, end));
                    }
                }

                return Decoration.set(builder, true);
            }
        },
        {
            decorations: (v) => v.decorations,
        }
    );
}
