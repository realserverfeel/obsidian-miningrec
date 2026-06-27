import { ItemView, WorkspaceLeaf, Menu, Notice, TFile, Modal, App } from 'obsidian';
import { FileMeta, MiningData } from './types';
import { JsonManager } from './JsonManager';
import { MdManager } from './MdManager';
import MiningPlugin from './main';

export const MINING_VIEW_TYPE = 'mining-manager-view';

export class MiningView extends ItemView {
    private data!: MiningData;
    private searchQuery = '';
    private listEl!: HTMLElement;

    constructor(
        leaf: WorkspaceLeaf,
        private plugin: MiningPlugin
    ) {
        super(leaf);
    }

    getViewType(): string {
        return MINING_VIEW_TYPE;
    }

    getDisplayText(): string {
        return 'Mining 管理器';
    }

    getIcon(): string {
        return 'audio-file';
    }

    async onOpen() {
        const container = this.containerEl.children[1];
        container.empty();
        container.addClass('mining-view-container');

        // ── Toolbar ──────────────────────────────────────
        const toolbar = container.createDiv('mining-view-toolbar');

        const searchWrap = toolbar.createDiv('mining-search-wrap');
        const searchInput = searchWrap.createEl('input', {
            type: 'text',
            placeholder: '搜索... (#标签 关键词)',
            cls: 'mining-search-input',
        });
        searchInput.addEventListener('input', () => {
            this.searchQuery = searchInput.value.trim();
            this.renderList();
        });

        this.initSearchSuggestions(searchInput, searchWrap);

        const tagBtn = toolbar.createEl('button', {
            text: '标签管理',
            cls: 'mining-toolbar-btn',
        });
        tagBtn.addEventListener('click', () => {
            new TagManageModal(
                this.plugin.app,
                this.plugin.jsonManager,
                () => this.refresh(),
                (tag) => {
                    this.searchQuery = `#${tag}`;
                    const inputEl = this.containerEl.querySelector('.mining-search-input') as HTMLInputElement;
                    if (inputEl) inputEl.value = this.searchQuery;
                    this.renderList();
                }
            ).open();
        });

        const syncBtn = toolbar.createEl('button', {
            text: '同步',
            cls: 'mining-toolbar-btn mod-cta',
        });
        syncBtn.addEventListener('click', () => {
            this.plugin.syncFromDropbox();
        });

        // ── List ─────────────────────────────────────────
        this.listEl = container.createDiv('mining-view-list');

        await this.refresh();
    }

    async refresh() {
        this.data = await this.plugin.jsonManager.read();
        this.renderList();
    }

    private renderList() {
        this.listEl.empty();
        const entries = this.filteredEntries();

        if (entries.length === 0) {
            this.listEl.createEl('div', {
                text: '无匹配录音',
                cls: 'mining-empty-hint',
            });
            return;
        }

        const groups = new Map<string, [string, FileMeta][]>();
        for (const entry of entries) {
            const filename = entry[0];
            const mLong = filename.match(/Mining_(\d{4})(\d{2})(\d{2})_/);
            const mShort = filename.match(/Mining_(\d{2})(\d{2})_/);
            let label = '未知日期';
            if (mLong) {
                label = `${mLong[1]}年${mLong[2]}月${mLong[3]}日`;
            } else if (mShort) {
                label = `2026年${mShort[1]}月${mShort[2]}日`;
            }
            if (!groups.has(label)) groups.set(label, []);
            groups.get(label)!.push(entry);
        }

        for (const [date, files] of groups) {
            this.listEl.createEl('h4', { text: date, cls: 'mining-date-header' });
            for (const [filename, meta] of files) {
                this.renderItem(filename, meta);
            }
        }
    }

    private filteredEntries(): [string, FileMeta][] {
        const folder = this.plugin.settings.miningFolderPath.trim() || 'Mining';
        const folderPrefix = folder.endsWith('/') ? folder : `${folder}/`;
        const physicalFiles = this.app.vault.getFiles()
            .filter(f => f.path.startsWith(folderPrefix) && f.name.endsWith('.m4a'))
            .map(f => f.name);

        const mergedEntries: [string, FileMeta][] = [];
        const seen = new Set<string>();

        for (const filename of physicalFiles) {
            seen.add(filename);
            const meta = this.data.fileMetadata[filename] ?? { tags: [] };
            mergedEntries.push([filename, meta]);
        }
        for (const [filename, meta] of Object.entries(this.data.fileMetadata)) {
            if (!seen.has(filename)) {
                mergedEntries.push([filename, meta]);
            }
        }

        const getComparableTimestamp = (filename: string): number => {
            const mLong = filename.match(/Mining_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/);
            if (mLong) {
                const [_, y, m, d, hh, mm, ss] = mLong;
                return new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}`).getTime();
            }
            const mShort = filename.match(/Mining_(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/);
            if (mShort) {
                const [_, m, d, hh, mm, ss] = mShort;
                return new Date(`2026-${m}-${d}T${hh}:${mm}:${ss}`).getTime();
            }
            return 0;
        };

        // Parse search query: space-separated tokens, # prefix = tag filter
        const tokens = this.searchQuery
            ? this.searchQuery.split(/\s+/).filter(Boolean).map(t => t.toLowerCase())
            : [];
        const tagFilters = tokens.filter(t => t.startsWith('#')).map(t => t.slice(1));
        const textFilters = tokens.filter(t => !t.startsWith('#'));

        return mergedEntries
            .filter(([filename, meta]) => {
                for (const tag of tagFilters) {
                    if (!meta.tags.some(t => t.toLowerCase().includes(tag))) return false;
                }
                for (const text of textFilters) {
                    const inName = filename.toLowerCase().includes(text);
                    const inNote = meta.note?.toLowerCase().includes(text) ?? false;
                    const inTags = meta.tags.some(t => t.toLowerCase().includes(text));
                    if (!inName && !inNote && !inTags) return false;
                }
                return true;
            })
            .sort(([a], [b]) => getComparableTimestamp(b) - getComparableTimestamp(a));
    }

    private renderItem(filename: string, meta: FileMeta) {
        const item = this.listEl.createDiv('mining-list-item');
        const stem = filename.replace('.m4a', '');

        // Header row
        const header = item.createDiv('mining-item-header');
        header.createEl('span', { text: stem, cls: 'mining-item-name' });

        // Play button
        const playBtn = header.createEl('button', { text: '▶', cls: 'mining-btn-play' });
        // Initial offset for triangle
        playBtn.style.paddingLeft = '2px';
        let audioEl: HTMLAudioElement | null = null;
        let progressEl: HTMLElement | null = null;
        let timeLabel: HTMLElement | null = null;

        playBtn.addEventListener('click', () => {
            if (audioEl) {
                audioEl.pause();
                audioEl.remove();
                audioEl = null;
                progressEl?.remove();
                progressEl = null;
                timeLabel?.remove();
                timeLabel = null;
                playBtn.textContent = '▶';
                playBtn.style.paddingLeft = '2px';
                return;
            }

            const folder = this.plugin.settings.miningFolderPath.trim() || 'Mining';
            const file = this.app.vault.getAbstractFileByPath(`${folder}/${filename}`);
            if (!(file instanceof TFile)) {
                new Notice('找不到音频文件');
                return;
            }
            const resourcePath = this.app.vault.getResourcePath(file);

            audioEl = item.createEl('audio', { cls: 'mining-audio-player' });
            audioEl.src = resourcePath;
            audioEl.controls = true;
            audioEl.play();
            playBtn.textContent = '⏸';
            playBtn.style.paddingLeft = '0px';

            audioEl.addEventListener('ended', () => {
                audioEl?.remove();
                audioEl = null;
                progressEl?.remove();
                progressEl = null;
                timeLabel?.remove();
                timeLabel = null;
                playBtn.textContent = '▶';
                playBtn.style.paddingLeft = '2px';
            });
        });

        // Tags row
        const tagsRow = item.createDiv('mining-item-tags');
        for (const tag of meta.tags) {
            const chip = tagsRow.createEl('span', { cls: 'mining-tag-chip' });
            chip.createSpan({ text: tag });
            const rm = chip.createEl('span', { text: '×', cls: 'mining-tag-rm' });
            rm.addEventListener('click', async (e) => {
                e.stopPropagation();
                await this.plugin.jsonManager.removeTagFromFile(filename, tag);
                await this.refresh();
            });
            chip.addEventListener('click', (e) => {
                e.stopPropagation();
                this.searchQuery = `#${tag}`;
                const searchInput = this.containerEl.querySelector('.mining-search-input') as HTMLInputElement;
                if (searchInput) {
                    searchInput.value = this.searchQuery;
                }
                this.renderList();
            });
            chip.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const menu = new Menu();
                menu.addItem(m => m
                    .setTitle(`重命名「${tag}」`)
                    .setIcon('pencil')
                    .onClick(() => {
                        new RenameTagModal(this.app, tag, this.plugin.jsonManager, () => this.refresh()).open();
                    }));
                menu.addItem(m => m
                    .setTitle(`全局彻底删除「${tag}」`)
                    .setIcon('trash')
                    .onClick(async () => {
                        if (!confirm(`确定在全球范围内彻底删除标签「${tag}」吗？\n该操作不可逆，将从所有包含此标签的录音中清除。`)) return;
                        await this.plugin.jsonManager.deleteTagGlobally(tag);
                        await this.refresh();
                        new Notice(`已全局彻底删除标签「${tag}」`);
                    }));
                menu.addItem(m => m
                    .setTitle('从当前录音中移除')
                    .setIcon('x')
                    .onClick(async () => {
                        await this.plugin.jsonManager.removeTagFromFile(filename, tag);
                        await this.refresh();
                    }));
                menu.showAtMouseEvent(e);
            });
        }

        // Note
        if (meta.note) {
            item.createEl('div', { text: `📝 ${meta.note}`, cls: 'mining-item-note' });
        }

        // Action buttons
        const actions = item.createDiv('mining-item-actions');
        const addTagBtn = actions.createEl('button', { text: '+标签', cls: 'mining-btn-small' });
        addTagBtn.addEventListener('click', () => {
            new FileTagsModal(this.app, filename, this.plugin.jsonManager, () => this.refresh()).open();
        });

        const noteBtn = actions.createEl('button', { text: '备注', cls: 'mining-btn-small' });
        noteBtn.addEventListener('click', () => {
            new FileNoteModal(this.app, filename, meta.note ?? '', this.plugin.jsonManager, () => this.refresh()).open();
        });

        const delBtn = actions.createEl('button', { text: '🗑️', cls: 'mining-btn-small mining-btn-danger' });
        delBtn.addEventListener('click', async () => {
            const folder = this.plugin.settings.miningFolderPath.trim() || 'Mining';
            const file = this.app.vault.getAbstractFileByPath(`${folder}/${filename}`);
            if (file instanceof TFile) {
                await this.app.vault.delete(file);
                await this.plugin.jsonManager.removeFileMetadata(filename);
                await this.refresh();
                new Notice(`已删除 ${filename}`);
            }
        });

        // Right-click context menu
        item.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            const menu = new Menu();
            menu.addItem(m => m
                .setTitle('复制文件名')
                .setIcon('clipboard-copy')
                .onClick(() => navigator.clipboard.writeText(filename)));
            menu.addItem(m => m
                .setTitle('复制路径')
                .setIcon('link')
                .onClick(() => {
                    const f = this.plugin.settings.miningFolderPath.trim() || 'Mining';
                    navigator.clipboard.writeText(`${f}/${filename}`);
                }));
            menu.showAtMouseEvent(e);
        });
    }

    private initSearchSuggestions(searchInput: HTMLInputElement, searchWrap: HTMLElement) {
        const popup = document.createElement('div');
        popup.className = 'mining-suggest-popup';
        popup.style.display = 'none';
        searchWrap.appendChild(popup);

        let selectedIndex = -1;
        let activeSuggestions: string[] = [];

        const closePopup = () => {
            popup.style.display = 'none';
            popup.empty();
            selectedIndex = -1;
            activeSuggestions = [];
        };

        const renderSuggestions = () => {
            const value = searchInput.value;
            const cursorPos = searchInput.selectionStart ?? 0;
            
            const beforeCursor = value.slice(0, cursorPos);
            const wordsBefore = beforeCursor.split(/\s+/);
            const currentWord = wordsBefore[wordsBefore.length - 1] || '';
            
            if (!currentWord.startsWith('#')) {
                closePopup();
                return;
            }

            const query = currentWord.slice(1).toLowerCase();
            const matchingTags = this.data.customTags.filter(t => 
                t.toLowerCase().includes(query)
            );

            if (matchingTags.length === 0) {
                closePopup();
                return;
            }

            activeSuggestions = matchingTags.map(t => `#${t}`);
            popup.empty();
            popup.style.display = 'block';

            activeSuggestions.forEach((sug, idx) => {
                const item = popup.createDiv({
                    cls: `mining-suggest-item${idx === selectedIndex ? ' is-selected' : ''}`,
                    text: sug,
                });
                item.addEventListener('click', (e) => {
                    e.stopPropagation();
                    selectSuggestion(sug);
                });
            });
        };

        const selectSuggestion = (sug: string) => {
            const value = searchInput.value;
            const cursorPos = searchInput.selectionStart ?? 0;
            const beforeCursor = value.slice(0, cursorPos);
            const afterCursor = value.slice(cursorPos);
            
            const wordsBefore = beforeCursor.split(/\s+/);
            wordsBefore[wordsBefore.length - 1] = sug;
            
            const newBeforeCursor = wordsBefore.join(' ') + ' ';
            searchInput.value = newBeforeCursor + afterCursor;
            searchInput.focus();
            
            searchInput.selectionStart = searchInput.selectionEnd = newBeforeCursor.length;

            this.searchQuery = searchInput.value.trim();
            this.renderList();
            closePopup();
        };

        searchInput.addEventListener('input', () => {
            renderSuggestions();
        });

        searchInput.addEventListener('click', () => {
            renderSuggestions();
        });

        searchInput.addEventListener('keydown', (e) => {
            if (popup.style.display === 'none') return;

            if (e.key === 'ArrowDown') {
                e.preventDefault();
                selectedIndex = (selectedIndex + 1) % activeSuggestions.length;
                renderSuggestions();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                selectedIndex = (selectedIndex - 1 + activeSuggestions.length) % activeSuggestions.length;
                renderSuggestions();
            } else if (e.key === 'Enter') {
                if (selectedIndex >= 0 && selectedIndex < activeSuggestions.length) {
                    e.preventDefault();
                    selectSuggestion(activeSuggestions[selectedIndex]);
                }
            } else if (e.key === 'Escape') {
                e.preventDefault();
                closePopup();
            }
        });

        document.addEventListener('click', (e) => {
            if (!searchWrap.contains(e.target as Node)) {
                closePopup();
            }
        });
    }

    async onClose() {
        this.containerEl.empty();
    }
}

// ── Tag Management Modal ────────────────────────────────────────

class TagManageModal extends Modal {
    constructor(
        app: App,
        private jsonManager: JsonManager,
        private onChanged: () => void,
        private onSearch: (tag: string) => void
    ) {
        super(app);
    }

    async onOpen() {
        const { contentEl } = this;
        contentEl.addClass('mining-tag-manage-modal');
        contentEl.createEl('h3', { text: '标签管理' });

        const data = await this.jsonManager.read();

        const searchInput = contentEl.createEl('input', {
            type: 'text',
            placeholder: '搜索标签...',
            cls: 'mining-search-input',
        });

        const listEl = contentEl.createDiv('mining-tag-manage-list');

        const renderTags = (filter: string) => {
            listEl.empty();
            const filtered = data.customTags.filter(t =>
                !filter || t.toLowerCase().includes(filter.toLowerCase())
            );

            for (const tag of filtered) {
                const count = Object.values(data.fileMetadata).filter(m => m.tags.includes(tag)).length;
                const row = listEl.createDiv('mining-tag-manage-row');

                // Left: Name and count badge
                const left = row.createDiv('mining-tag-manage-left');
                const nameEl = left.createSpan({ text: tag, cls: 'mining-tag-manage-name' });
                left.createSpan({ text: `${count} 条`, cls: 'mining-tag-manage-count' });

                // Right: Hover actions
                const actionsEl = row.createDiv('mining-tag-manage-actions');

                const renameBtn = actionsEl.createEl('button', { text: '✏️', cls: 'mining-tag-action-btn' });
                renameBtn.title = '重命名';
                renameBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    new RenameTagModal(this.app, tag, this.jsonManager, async () => {
                        await this.onOpen();
                        this.onChanged();
                    }).open();
                });

                const delBtn = actionsEl.createEl('button', { text: '🗑️', cls: 'mining-tag-action-btn danger' });
                delBtn.title = '删除';
                delBtn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    new ConfirmationModal(
                        this.app,
                        '全局彻底删除标签',
                        `确定在全球范围内彻底删除标签「${tag}」吗？\n该操作不可逆，将从所有包含此标签的录音中清除。`,
                        async () => {
                            await this.jsonManager.deleteTagGlobally(tag);
                            await this.onOpen();
                            this.onChanged();
                        }
                    ).open();
                });

                // Right-click
                row.addEventListener('contextmenu', (e) => {
                    e.preventDefault();
                    const menu = new Menu();
                    menu.addItem(m => m.setTitle('在主界面检索此标签').setIcon('search').onClick(() => {
                        this.close();
                        this.onSearch(tag);
                    }));
                    menu.addItem(m => m.setTitle('改名').setIcon('pencil').onClick(() => renameBtn.click()));
                    menu.addItem(m => m.setTitle('删除').setIcon('trash').onClick(() => delBtn.click()));
                    menu.addItem(m => m.setTitle('复制').setIcon('clipboard-copy').onClick(() => navigator.clipboard.writeText(tag)));
                    menu.showAtMouseEvent(e);
                });
            }
        };

        searchInput.addEventListener('input', () => renderTags(searchInput.value));
        renderTags('');

        // Add new tag
        const addRow = contentEl.createDiv('mining-tag-manage-add');
        const addInput = addRow.createEl('input', {
            type: 'text',
            placeholder: '新建标签...',
            cls: 'mining-inline-input',
        });
        const addBtn = addRow.createEl('button', { text: '添加', cls: 'mining-btn-small' });
        addBtn.addEventListener('click', async () => {
            const tag = addInput.value.trim();
            if (!tag) return;
            await this.jsonManager.addTagToPool(tag);
            addInput.value = '';
            await this.onOpen();
            this.onChanged();
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}

// ── Rename Tag Modal (Global) ──────────────────────────────────

class RenameTagModal extends Modal {
    private data!: MiningData;

    constructor(
        app: App,
        private oldTag: string,
        private jsonManager: JsonManager,
        private onChanged: () => void
    ) {
        super(app);
    }

    async onOpen() {
        this.data = await this.jsonManager.read();
        this.render();
    }

    render() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('mining-rename-tag-modal');
        contentEl.createEl('h3', { text: `全局重命名标签: ${this.oldTag}` });

        // Wrapped in relative wrapper for absolute popup position
        const inputWrap = contentEl.createDiv();
        inputWrap.style.position = 'relative';
        inputWrap.style.width = '100%';
        inputWrap.style.marginBottom = '16px';

        const input = inputWrap.createEl('input', {
            type: 'text',
            value: this.oldTag,
            cls: 'mining-inline-input',
        });
        input.style.width = '100%';

        const popup = document.createElement('div');
        popup.className = 'mining-suggest-popup';
        popup.style.display = 'none';
        inputWrap.appendChild(popup);

        const btnRow = contentEl.createDiv({ cls: 'mining-modal-btn-row' });
        btnRow.style.display = 'flex';
        btnRow.style.justifyContent = 'flex-end';
        btnRow.style.gap = '8px';

        const cancelBtn = btnRow.createEl('button', { text: '取消', cls: 'mining-btn-small' });
        cancelBtn.addEventListener('click', () => this.close());

        const confirmBtn = btnRow.createEl('button', { text: '确定重命名', cls: 'mining-btn-small mod-cta' });
        confirmBtn.addEventListener('click', () => {
            const newName = input.value.trim();
            if (!newName || newName === this.oldTag) {
                this.close();
                return;
            }
            new ConfirmationModal(
                this.app,
                '全局重命名标签',
                `确定将全局标签「${this.oldTag}」重命名为「${newName}」吗？\n该操作会影响所有包含此标签的录音。`,
                async () => {
                    await this.jsonManager.renameTagGlobally(this.oldTag, newName);
                    this.close();
                    this.onChanged();
                    new Notice(`已成功将标签重命名为「${newName}」`);
                }
            ).open();
        });

        let selectedIndex = -1;
        let activeSuggestions: string[] = [];

        const closePopup = () => {
            popup.style.display = 'none';
            popup.empty();
            selectedIndex = -1;
            activeSuggestions = [];
        };

        const renderSuggestions = () => {
            const query = input.value.trim().toLowerCase();
            if (!query) {
                closePopup();
                return;
            }

            const matches = this.data.customTags.filter(
                t => t.toLowerCase().includes(query) && t !== this.oldTag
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
                item.addEventListener('click', (e) => {
                    e.stopPropagation();
                    selectSuggestion(sug);
                });
            });
        };

        const selectSuggestion = (sug: string) => {
            input.value = sug;
            closePopup();
        };

        input.addEventListener('input', renderSuggestions);
        input.addEventListener('keydown', (e) => {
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
                        selectSuggestion(activeSuggestions[selectedIndex]);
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
                confirmBtn.click();
            }
        });

        document.addEventListener('click', (e) => {
            if (!inputWrap.contains(e.target as Node)) {
                closePopup();
            }
        });

        input.focus();
        input.select();
    }

    onClose() {
        this.contentEl.empty();
    }
}

// ── Confirmation Modal (Native Obsidian UI) ─────────────────────

export class ConfirmationModal extends Modal {
    constructor(
        app: App,
        private modalTitle: string,
        private message: string,
        private onConfirm: () => void
    ) {
        super(app);
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('mining-confirm-modal');
        
        contentEl.createEl('h3', { text: this.modalTitle });
        
        const textContainer = contentEl.createEl('p', { cls: 'mining-confirm-text' });
        textContainer.style.whiteSpace = 'pre-wrap';
        textContainer.style.lineHeight = '1.5';
        textContainer.style.color = 'var(--text-normal)';
        textContainer.style.margin = '12px 0 20px 0';
        textContainer.textContent = this.message;

        const btnRow = contentEl.createDiv({ cls: 'mining-modal-btn-row' });
        btnRow.style.display = 'flex';
        btnRow.style.justifyContent = 'flex-end';
        btnRow.style.gap = '8px';

        const cancelBtn = btnRow.createEl('button', { text: '取消', cls: 'mining-btn-small' });
        cancelBtn.addEventListener('click', () => this.close());

        const confirmBtn = btnRow.createEl('button', { text: '确定', cls: 'mining-btn-small mining-btn-danger' });
        confirmBtn.addEventListener('click', () => {
            this.close();
            this.onConfirm();
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}

// ── File Tags Management Modal (Mini) ───────────────────────────

class FileTagsModal extends Modal {
    private data!: MiningData;

    constructor(
        app: App,
        private filename: string,
        private jsonManager: JsonManager,
        private onChanged: () => void
    ) {
        super(app);
    }

    async onOpen() {
        this.data = await this.jsonManager.read();
        this.render();
    }

    async refresh() {
        this.data = await this.jsonManager.read();
        this.render();
    }

    render() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('mining-tags-modal');
        contentEl.createEl('h3', { text: `标签管理: ${this.filename.replace('.m4a', '')}` });

        const meta = this.data.fileMetadata[this.filename] ?? { tags: [] };

        // Current tags list
        const tagsWrap = contentEl.createDiv('mining-tags-wrap');
        tagsWrap.style.display = 'flex';
        tagsWrap.style.flexWrap = 'wrap';
        tagsWrap.style.gap = '6px';
        tagsWrap.style.marginBottom = '16px';

        if (!meta.tags || meta.tags.length === 0) {
            tagsWrap.createEl('span', { text: '当前录音暂无标签', cls: 'mining-empty-hint-small' });
        } else {
            for (const tag of meta.tags) {
                const chip = tagsWrap.createEl('span', { cls: 'mining-tag-chip' });
                chip.createSpan({ text: tag });
                const rm = chip.createEl('span', { text: '×', cls: 'mining-tag-rm' });
                rm.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    await this.jsonManager.removeTagFromFile(this.filename, tag);
                    await this.refresh();
                    this.onChanged();
                });
            }
        }

        // Input row for adding tag
        const inputRow = contentEl.createDiv();
        inputRow.style.display = 'flex';
        inputRow.style.gap = '8px';
        inputRow.style.marginBottom = '8px';

        // Wrapped in relative wrapper for absolute popup positioning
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

        const doAdd = async () => {
            const tag = tagInput.value.trim();
            if (!tag) return;
            await this.jsonManager.addTagToFile(this.filename, tag);
            tagInput.value = '';
            closePopup();
            await this.refresh();
            this.onChanged();
        };

        addBtn.addEventListener('click', doAdd);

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
                t => t.toLowerCase().includes(query) && (!meta.tags || !meta.tags.includes(t))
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
            tagInput.value = '';
            closePopup();
            await this.refresh();
            this.onChanged();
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

        tagInput.focus();
    }

    onClose() {
        this.contentEl.empty();
    }
}

// ── File Note Management Modal (Mini) ───────────────────────────

class FileNoteModal extends Modal {
    constructor(
        app: App,
        private filename: string,
        private currentNote: string,
        private jsonManager: JsonManager,
        private onChanged: () => void
    ) {
        super(app);
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('mining-note-modal');
        contentEl.createEl('h3', { text: `编辑备注: ${this.filename.replace('.m4a', '')}` });

        const textarea = contentEl.createEl('textarea', {
            cls: 'mining-note-textarea-modal',
            placeholder: '在此输入该录音的备注信息...',
        });
        textarea.value = this.currentNote;
        textarea.rows = 6;
        textarea.style.width = '100%';
        textarea.style.marginBottom = '16px';

        const btnRow = contentEl.createDiv({ cls: 'mining-modal-btn-row' });
        btnRow.style.display = 'flex';
        btnRow.style.justifyContent = 'flex-end';
        btnRow.style.gap = '8px';

        const cancelBtn = btnRow.createEl('button', { text: '取消', cls: 'mining-btn-small' });
        cancelBtn.addEventListener('click', () => this.close());

        const saveBtn = btnRow.createEl('button', { text: '保存', cls: 'mining-btn-small mod-cta' });
        saveBtn.addEventListener('click', async () => {
            await this.jsonManager.updateNote(this.filename, textarea.value);
            this.close();
            this.onChanged();
        });

        textarea.focus();
    }

    onClose() {
        this.contentEl.empty();
    }
}
