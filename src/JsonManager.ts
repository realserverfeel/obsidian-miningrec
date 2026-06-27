import { App, TFile, normalizePath } from 'obsidian';
import { MiningData, FileMeta } from './types';
import { MiningSettings } from './settings';

export class JsonManager {
    constructor(private app: App, public readonly settings: MiningSettings) {}

    private getJsonPath(): string {
        return normalizePath(`${this.settings.miningFolderPath}/mining_data.json`);
    }

    async read(): Promise<MiningData> {
        const path = this.getJsonPath();
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) {
            return { customTags: [], fileMetadata: {} };
        }
        try {
            const content = await this.app.vault.read(file);
            const parsed = JSON.parse(content) as MiningData;
            return {
                customTags: parsed.customTags ?? [],
                fileMetadata: parsed.fileMetadata ?? {},
            };
        } catch {
            return { customTags: [], fileMetadata: {} };
        }
    }

    async write(data: MiningData): Promise<void> {
        const path = this.getJsonPath();
        const content = JSON.stringify(data, null, 2);
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) {
            await this.app.vault.modify(file, content);
        } else {
            await this.app.vault.create(path, content);
        }
    }

    async addTagToFile(filename: string, tag: string): Promise<void> {
        const data = await this.read();
        const meta: FileMeta = data.fileMetadata[filename] ?? { tags: [] };
        if (!meta.tags.includes(tag)) {
            meta.tags = [...meta.tags, tag];
        }
        meta.lastModified = Date.now();
        data.fileMetadata[filename] = meta;
        if (!data.customTags.includes(tag)) {
            data.customTags = [...data.customTags, tag].sort();
        }
        await this.write(data);
    }

    async removeTagFromFile(filename: string, tag: string): Promise<void> {
        const data = await this.read();
        const meta = data.fileMetadata[filename];
        if (!meta) return;
        meta.tags = meta.tags.filter(t => t !== tag);
        meta.lastModified = Date.now();
        await this.write(data);
    }

    async updateNote(filename: string, note: string): Promise<void> {
        const data = await this.read();
        const meta: FileMeta = data.fileMetadata[filename] ?? { tags: [] };
        meta.note = note.trim() || undefined;
        meta.lastModified = Date.now();
        data.fileMetadata[filename] = meta;
        await this.write(data);
    }

    async addTagToPool(tag: string): Promise<void> {
        const data = await this.read();
        if (!data.customTags.includes(tag)) {
            data.customTags = [...data.customTags, tag].sort();
            await this.write(data);
        }
    }

    async deleteTagGlobally(tag: string): Promise<void> {
        const data = await this.read();
        data.customTags = data.customTags.filter(t => t !== tag);
        for (const filename of Object.keys(data.fileMetadata)) {
            const meta = data.fileMetadata[filename];
            if (meta.tags.includes(tag)) {
                meta.tags = meta.tags.filter(t => t !== tag);
                meta.lastModified = Date.now();
            }
        }
        await this.write(data);
    }

    async renameTagGlobally(oldName: string, newName: string): Promise<void> {
        const data = await this.read();
        data.customTags = data.customTags.map(t => t === oldName ? newName : t).sort();
        for (const filename of Object.keys(data.fileMetadata)) {
            const meta = data.fileMetadata[filename];
            if (meta.tags.includes(oldName)) {
                meta.tags = meta.tags.map(t => t === oldName ? newName : t);
                meta.lastModified = Date.now();
            }
        }
        await this.write(data);
    }

    async removeFileMetadata(filename: string): Promise<void> {
        const data = await this.read();
        delete data.fileMetadata[filename];
        await this.write(data);
    }
}
