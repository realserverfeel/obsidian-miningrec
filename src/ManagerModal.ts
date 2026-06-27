import { App, Modal, Notice } from 'obsidian';
import { FileMeta, MiningData } from './types';
import { JsonManager } from './JsonManager';
import { MdManager } from './MdManager';

export class ManagerModal extends Modal {
    private data!: MiningData;
    private searchQuery = '';
    private selectedTag: string | null = null;

    constructor(
        app: App,
        private readonly jsonManager: JsonManager,
        private readonly mdManager: MdManager
    ) {
        super(app);
        this.modalEl.addClass('mining-manager-modal');
    }

    async onOpen() {
        this.data = await this.jsonManager.read();
        this.render();
    }

    private async render() {
        const { contentEl } = this;
        contentEl.empty();

        contentEl.createEl('h2', { text: 'Mining Recorder 管理器', cls: 'mining-manager-title' });

        // ── Search ────────────────────────────────────────
        const searchInput = contentEl.createEl('input', {
            type: 'text',
            placeholder: '搜索文件名、备注、标签...',
            cls: 'mining-search-input',
            value: this.searchQuery,
        });
        searchInput.addEventListener('input', () => {
            this.searchQuery = searchInput.value;
            this.renderList(listEl);
        });

        // ── Tag filters ───────────────────────────────────
        const filterEl = contentEl.createDiv('mining-filter-row');

        // ── Recording list ────────────────────────────────
        const listEl = contentEl.createDiv('mining-list');

        this.renderFilters(filterEl, listEl);
        this.renderList(listEl);

        // ── Divider ───────────────────────────────────────
        contentEl.createEl('hr', { cls: 'mining-divider' });

        // ── Global tag pool ───────────────────────────────
        contentEl.createEl('h3', { text: '全局标签库', cls: 'mining-section-label' });
        const poolEl = contentEl.createDiv('mining-tag-pool');
        this.renderTagPool(poolEl);

        // ── MD sync actions ───────────────────────────────
        contentEl.createEl('hr', { cls: 'mining-divider' });
        const actionsEl = contentEl.createDiv('mining-actions-row');

        const appendBtn = actionsEl.createEl('button', {
            text: '同步新录音到 MD',
            cls: 'mining-btn-small',
        });
        appendBtn.addEventListener('click', async () => {
            const added = await this.mdManager.appendNewRecordings(this.data);
            new Notice(added.length > 0 ? `已追加 ${added.length} 条新录音` : '无新录音');
        });

        const checkBtn = actionsEl.createEl('button', {
            text: '检查未同步录音',
            cls: 'mining-btn-small',
        });
        checkBtn.addEventListener('click', async () => {
            const missing = await this.mdManager.getMissingRecordings(this.data);
            if (missing.length === 0) {
                new Notice('MD 文件已包含所有录音');
            } else {
                new Notice(`有 ${missing.length} 条录音未同步到 MD`);
            }
        });
    }

    // ── Filters ───────────────────────────────────────────
    private renderFilters(container: HTMLElement, listEl: HTMLElement) {
        container.empty();

        const makeChip = (label: string, active: boolean, onClick: () => void) => {
            const chip = container.createEl('span', {
                text: label,
                cls: `mining-filter-chip${active ? ' active' : ''}`,
            });
            chip.addEventListener('click', () => {
                onClick();
                this.renderFilters(container, listEl);
                this.renderList(listEl);
            });
        };

        makeChip('全部', this.selectedTag === null, () => { this.selectedTag = null; });
        for (const tag of this.data.customTags) {
            makeChip(tag, this.selectedTag === tag, () => {
                this.selectedTag = this.selectedTag === tag ? null : tag;
            });
        }
    }

    // ── Recording list ────────────────────────────────────
    private renderList(container: HTMLElement) {
        container.empty();

        const entries = this.filteredEntries();
        if (entries.length === 0) {
            container.createEl('p', { text: '无录音', cls: 'mining-empty-hint' });
            return;
        }

        // Group by date derived from filename (supports both yyyyMMdd and MMdd)
        const groups = new Map<string, [string, FileMeta][]>();
        for (const entry of entries) {
            const filename = entry[0];
            const mLong = filename.match(/Mining_(\d{4})(\d{2})(\d{2})_/);
            const mShort = filename.match(/Mining_(\d{2})(\d{2})_/);

            let label = '未知日期';
            if (mLong) {
                label = `${mLong[1]}年${mLong[2]}月${mLong[3]}日`;
            } else if (mShort) {
                label = `2026年${mShort[1]}月${mShort[2]}日`; // 历史遗留旧格式默认为 2026 年
            }

            if (!groups.has(label)) groups.set(label, []);
            groups.get(label)!.push(entry);
        }

        for (const [date, files] of groups) {
            container.createEl('h4', { text: date, cls: 'mining-date-header' });
            for (const [filename, meta] of files) {
                this.renderItem(container, filename, meta);
            }
        }
    }

    private filteredEntries(): [string, FileMeta][] {
        // 1. 获取物理扫盘的文件名列表
        const folder = this.jsonManager.settings.miningFolderPath.trim() || 'Mining';
        const folderPrefix = folder.endsWith('/') ? folder : `${folder}/`;
        const physicalFiles = this.app.vault.getFiles()
            .filter(f => f.path.startsWith(folderPrefix) && f.name.endsWith('.m4a'))
            .map(f => f.name);

        // 2. 建立合并后的 entries (融合物理扫盘 + JSON 登记)
        const mergedEntries: [string, FileMeta][] = [];
        const seen = new Set<string>();

        // a. 先加入所有的本地物理文件，若 JSON 中有登记用 JSON 的，否则提供一个空模板
        for (const filename of physicalFiles) {
            seen.add(filename);
            const meta = this.data.fileMetadata[filename] ?? { tags: [] };
            mergedEntries.push([filename, meta]);
        }

        // b. 补偿加入那些在云端 JSON 里已经登记，但是可能还没下载下来的条目
        for (const [filename, meta] of Object.entries(this.data.fileMetadata)) {
            if (!seen.has(filename)) {
                mergedEntries.push([filename, meta]);
            }
        }

        // Helper：高精度时间戳提取，用以实现跨年份精确按录音时间倒序排列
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
            return 0; // 无法识别的格式垫底
        };

        // 3. 执行过滤与高精度排序
        return mergedEntries
            .filter(([filename, meta]) => {
                if (this.selectedTag && !meta.tags.includes(this.selectedTag)) return false;
                if (this.searchQuery) {
                    const q = this.searchQuery.toLowerCase();
                    return (
                        filename.toLowerCase().includes(q) ||
                        (meta.note?.toLowerCase().includes(q) ?? false) ||
                        meta.tags.some(t => t.toLowerCase().includes(q))
                    );
                }
                return true;
            })
            .sort(([a], [b]) => getComparableTimestamp(b) - getComparableTimestamp(a));
    }

    private renderItem(container: HTMLElement, filename: string, meta: FileMeta) {
        const item = container.createDiv('mining-list-item');
        const stem = filename.replace('.m4a', '');

        const header = item.createDiv('mining-item-header');
        header.createEl('span', { text: stem, cls: 'mining-item-name' });

        // Tags row
        const tagsRow = item.createDiv('mining-item-tags');
        this.renderItemTagChips(tagsRow, filename, meta, item);

        // Note preview
        if (meta.note) {
            item.createEl('div', { text: `📝 ${meta.note}`, cls: 'mining-item-note' });
        }

        // Inline edit area (toggled)
        const editArea = item.createDiv('mining-inline-edit');
        editArea.style.display = 'none';

        const editBtn = header.createEl('button', { text: '编辑', cls: 'mining-btn-tiny' });
        editBtn.addEventListener('click', () => {
            const isOpen = editArea.style.display !== 'none';
            editArea.style.display = isOpen ? 'none' : 'block';
            if (!isOpen) this.buildInlineEdit(editArea, filename, meta, item);
        });
    }

    private renderItemTagChips(
        container: HTMLElement,
        filename: string,
        meta: FileMeta,
        itemEl: HTMLElement
    ) {
        container.empty();
        for (const tag of meta.tags) {
            const chip = container.createEl('span', { cls: 'mining-tag-chip small' });
            chip.createSpan({ text: tag });
            const rm = chip.createEl('button', { text: '×', cls: 'mining-tag-rm' });
            rm.addEventListener('click', async () => {
                await this.jsonManager.removeTagFromFile(filename, tag);
                await this.refreshData();
                this.renderItemTagChips(container, filename, this.data.fileMetadata[filename] ?? { tags: [] }, itemEl);
            });
        }
    }

    private buildInlineEdit(
        container: HTMLElement,
        filename: string,
        meta: FileMeta,
        itemEl: HTMLElement
    ) {
        container.empty();

        // Add tag
        const inputRow = container.createDiv('mining-input-row');
        const tagInput = inputRow.createEl('input', {
            type: 'text',
            placeholder: '添加标签...',
            cls: 'mining-tag-input',
        });
        const addBtn = inputRow.createEl('button', { text: '添加', cls: 'mining-btn-small' });

        const doAdd = async () => {
            const tag = tagInput.value.trim();
            if (!tag) return;
            await this.jsonManager.addTagToFile(filename, tag);
            tagInput.value = '';
            await this.refreshData();
            const tagsRow = itemEl.querySelector('.mining-item-tags') as HTMLElement;
            if (tagsRow) this.renderItemTagChips(tagsRow, filename, this.data.fileMetadata[filename] ?? { tags: [] }, itemEl);
        };
        addBtn.addEventListener('click', doAdd);
        tagInput.addEventListener('keydown', e => { if (e.key === 'Enter') doAdd(); });

        // Edit note
        const noteArea = container.createEl('textarea', {
            cls: 'mining-note-textarea',
            placeholder: '备注...',
        });
        noteArea.value = meta.note ?? '';
        noteArea.rows = 3;

        const saveBtn = container.createEl('button', { text: '保存备注', cls: 'mining-btn-small' });
        saveBtn.addEventListener('click', async () => {
            await this.jsonManager.updateNote(filename, noteArea.value);
            await this.refreshData();
            const noteEl = itemEl.querySelector('.mining-item-note') as HTMLElement;
            if (noteEl) noteEl.textContent = `📝 ${noteArea.value}`;
            new Notice('已保存');
        });
    }

    // ── Tag pool ──────────────────────────────────────────
    private renderTagPool(container: HTMLElement) {
        container.empty();

        const chipsEl = container.createDiv('mining-pool-chips');
        for (const tag of this.data.customTags) {
            const chip = chipsEl.createEl('span', { cls: 'mining-tag-chip' });
            chip.createSpan({ text: tag });
            const rm = chip.createEl('button', { text: '×', cls: 'mining-tag-rm danger' });
            rm.title = '从所有录音中删除此标签';
            rm.addEventListener('click', async () => {
                if (!confirm(`删除标签"${tag}"？将从所有录音中移除。`)) return;
                await this.jsonManager.deleteTagGlobally(tag);
                await this.refreshData();
                this.renderTagPool(container);
                new Notice(`标签"${tag}"已删除`);
            });
        }

        const inputRow = container.createDiv('mining-input-row');
        const poolInput = inputRow.createEl('input', {
            type: 'text',
            placeholder: '新标签...',
            cls: 'mining-tag-input',
        });
        const poolAddBtn = inputRow.createEl('button', { text: '+ 添加到标签库', cls: 'mining-btn-small' });
        poolAddBtn.addEventListener('click', async () => {
            const tag = poolInput.value.trim();
            if (!tag) return;
            await this.jsonManager.addTagToPool(tag);
            poolInput.value = '';
            await this.refreshData();
            this.renderTagPool(container);
        });
    }

    private async refreshData() {
        this.data = await this.jsonManager.read();
    }

    onClose() {
        this.contentEl.empty();
    }
}
