import { App, Modal, Notice } from 'obsidian';
import { FileMeta, MiningData } from './types';
import { JsonManager } from './JsonManager';

export class EditModal extends Modal {
    private data!: MiningData;
    private meta!: FileMeta;

    constructor(
        app: App,
        private readonly filename: string,
        private readonly jsonManager: JsonManager,
        private readonly onOpenManager: () => void
    ) {
        super(app);
        this.modalEl.addClass('mining-edit-modal');
    }

    async onOpen() {
        this.data = await this.jsonManager.read();
        this.meta = this.data.fileMetadata[this.filename] ?? { tags: [] };
        this.render();
    }

    private render() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('mining-edit-modal-content');

        const stem = this.filename.replace('.m4a', '');
        contentEl.createEl('h3', { text: stem, cls: 'mining-modal-title' });

        // ── Tags ──────────────────────────────────────────
        contentEl.createEl('p', { text: '标签', cls: 'mining-section-label' });

        const tagsWrap = contentEl.createDiv('mining-tags-wrap');
        tagsWrap.style.display = 'flex';
        tagsWrap.style.flexWrap = 'wrap';
        tagsWrap.style.gap = '6px';
        tagsWrap.style.marginBottom = '12px';
        this.renderTagChips(tagsWrap);

        // Tag input row with dropdown positioning
        const inputRow = contentEl.createDiv('mining-input-row');
        inputRow.style.display = 'flex';
        inputRow.style.gap = '8px';
        inputRow.style.marginBottom = '16px';

        const inputWrap = inputRow.createDiv();
        inputWrap.style.position = 'relative';
        inputWrap.style.flex = '1';

        const tagInput = inputWrap.createEl('input', {
            type: 'text',
            placeholder: '输入标签并按回车...',
            cls: 'mining-inline-input',
        });
        tagInput.style.width = '100%';

        const popup = document.createElement('div');
        popup.className = 'mining-suggest-popup';
        popup.style.display = 'none';
        inputWrap.appendChild(popup);

        const addBtn = inputRow.createEl('button', { text: '添加', cls: 'mining-btn-small mod-cta' });

        let selectedIndex = -1;
        let activeSuggestions: string[] = [];

        const closePopup = () => {
            popup.style.display = 'none';
            popup.empty();
            selectedIndex = -1;
            activeSuggestions = [];
        };

        const renderSuggestions = () => {
            const query = tagInput.value.trim().toLowerCase();
            if (!query) {
                closePopup();
                return;
            }

            const matches = this.data.customTags.filter(
                t => t.toLowerCase().includes(query) && !this.meta.tags.includes(t)
            );

            if (matches.length === 0) {
                closePopup();
                return;
            }

            activeSuggestions = matches;
            popup.empty();
            popup.style.display = 'block';

            activeSuggestions.forEach((sug, idx) => {
                const item = popup.createDiv({
                    cls: `mining-suggest-item${idx === selectedIndex ? ' is-selected' : ''}`,
                    text: sug,
                });
                item.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    await selectSuggestion(sug);
                });
            });
        };

        const selectSuggestion = async (sug: string) => {
            await this.jsonManager.addTagToFile(this.filename, sug);
            await this.refreshMeta();
            tagInput.value = '';
            closePopup();
            this.renderTagChips(tagsWrap);
        };

        const doAdd = async () => {
            const tag = tagInput.value.trim();
            if (!tag) return;
            await this.jsonManager.addTagToFile(this.filename, tag);
            await this.refreshMeta();
            tagInput.value = '';
            closePopup();
            this.renderTagChips(tagsWrap);
        };

        tagInput.addEventListener('input', renderSuggestions);

        tagInput.addEventListener('keydown', async (e) => {
            if (popup.style.display !== 'none') {
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    selectedIndex = (selectedIndex + 1) % activeSuggestions.length;
                    renderSuggestions();
                    return;
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    selectedIndex = (selectedIndex - 1 + activeSuggestions.length) % activeSuggestions.length;
                    renderSuggestions();
                    return;
                } else if (e.key === 'Enter') {
                    if (selectedIndex >= 0 && selectedIndex < activeSuggestions.length) {
                        e.preventDefault();
                        await selectSuggestion(activeSuggestions[selectedIndex]);
                        return;
                    }
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    closePopup();
                    return;
                }
            }

            if (e.key === 'Enter') {
                e.preventDefault();
                await doAdd();
            }
        });

        document.addEventListener('click', (e) => {
            if (!inputWrap.contains(e.target as Node)) {
                closePopup();
            }
        });

        addBtn.addEventListener('click', doAdd);

        // ── Note ──────────────────────────────────────────
        contentEl.createEl('p', { text: '备注', cls: 'mining-section-label' });

        const noteArea = contentEl.createEl('textarea', {
            cls: 'mining-note-textarea-modal',
            placeholder: '添加备注...',
        });
        noteArea.value = this.meta.note ?? '';
        noteArea.rows = 4;
        noteArea.style.width = '100%';
        noteArea.style.marginBottom = '16px';

        // ── Footer ────────────────────────────────────────
        contentEl.createEl('hr', { cls: 'mining-divider' });

        const footer = contentEl.createDiv('mining-modal-footer');
        footer.style.display = 'flex';
        footer.style.justifyContent = 'space-between';
        footer.style.alignItems = 'center';
        footer.style.marginTop = '12px';

        const managerBtn = footer.createEl('button', {
            text: '打开总管理器',
            cls: 'mining-btn-small',
        });
        managerBtn.addEventListener('click', () => {
            this.close();
            this.onOpenManager();
        });

        const saveNoteBtn = footer.createEl('button', {
            text: '保存备注',
            cls: 'mining-btn-small mod-cta',
        });
        saveNoteBtn.addEventListener('click', async () => {
            await this.jsonManager.updateNote(this.filename, noteArea.value);
            new Notice('备注已保存');
            this.close();
        });
    }

    private renderTagChips(container: HTMLElement) {
        container.empty();
        if (this.meta.tags.length === 0) {
            container.createEl('span', { text: '当前录音暂无标签', cls: 'mining-empty-hint-small' });
            return;
        }
        for (const tag of this.meta.tags) {
            const chip = container.createEl('span', { cls: 'mining-tag-chip' });
            chip.createSpan({ text: tag });
            const rm = chip.createEl('span', { text: '×', cls: 'mining-tag-rm' });
            rm.addEventListener('click', async () => {
                await this.jsonManager.removeTagFromFile(this.filename, tag);
                await this.refreshMeta();
                this.renderTagChips(container);
            });
        }
    }

    private async refreshMeta() {
        this.data = await this.jsonManager.read();
        this.meta = this.data.fileMetadata[this.filename] ?? { tags: [] };
    }

    onClose() {
        this.contentEl.empty();
    }
}
