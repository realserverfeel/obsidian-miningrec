import { App, TFile, normalizePath } from 'obsidian';
import { MiningData, FileMeta } from './types';
import { MiningSettings } from './settings';

export class MdManager {
    constructor(private app: App, private settings: MiningSettings) {}

    private getMdPath(): string {
        return normalizePath(
            `${this.settings.miningFolderPath}/${this.settings.mdFileName}`
        );
    }

    /** Split the file into an editable body and a protected footer.
     *  The protected footer starts at the LAST standalone `---` line and runs
     *  to EOF (the divider line itself is part of the footer). Returns the whole
     *  content as body with no footer when no such divider exists. */
    private splitProtectedFooter(content: string): { body: string; footer: string; hasFooter: boolean } {
        const lines = content.split('\n');
        let dividerIdx = -1;
        for (let i = lines.length - 1; i >= 0; i--) {
            if (/^-{3,}$/.test(lines[i].trim())) {
                dividerIdx = i;
                break;
            }
        }
        if (dividerIdx === -1) {
            return { body: content, footer: '', hasFooter: false };
        }
        return {
            body: lines.slice(0, dividerIdx).join('\n'),
            footer: lines.slice(dividerIdx).join('\n'),
            hasFooter: true,
        };
    }

    /** Reattach the protected footer below freshly generated body content. */
    private withFooter(body: string, footer: string, hasFooter: boolean): string {
        if (!hasFooter) return body;
        return `${body.trimEnd()}\n\n${footer}`;
    }

    /** Daily Incremental Sync: Absolute vacuum safety.
     *  Only scans for physical files missing from the existing MD file,
     *  and appends them chronologically (oldest to newest) to the end of the file.
     *  NEVER parses, touches, or overwrites any existing text! */
    async appendNewRecordings(data: MiningData): Promise<string[]> {
        const mdPath = this.getMdPath();
        let content = '';

        const file = this.app.vault.getAbstractFileByPath(mdPath);
        if (file instanceof TFile) {
            content = await this.app.vault.read(file);
        } else {
            // Fallback: If MD file doesn't exist, we must do a full rebuild to create a pristine file
            return this.rebuildMdFile(data);
        }

        // 1. Identify physical files missing in MD
        const missingFiles = await this.getMissingRecordings(data);
        if (missingFiles.length === 0) return [];

        // Helper: high-precision timestamp extraction for sorting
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

        // Sort ascending (earliest to latest / oldest first)
        const sortedMissing = [...missingFiles].sort((a, b) => getComparableTimestamp(a) - getComparableTimestamp(b));

        // Separate the protected footer (last `---` and below) from the editable body
        const { body, footer, hasFooter } = this.splitProtectedFooter(content);

        // 2. Identify the last date heading in the existing body to avoid duplicate headings
        const lastHeadingRegex = /## 📅 ([^\n\r]+)/g;
        let lastHeadingMatch: RegExpExecArray | null = null;
        let match;
        while ((match = lastHeadingRegex.exec(body)) !== null) {
            lastHeadingMatch = match;
        }
        const lastDateLabel = lastHeadingMatch ? lastHeadingMatch[1].trim() : '';

        // 3. Build the append block chronologically
        const appendLines: string[] = [];
        let currentDateLabel = lastDateLabel;

        for (const filename of sortedMissing) {
            const meta = data.fileMetadata[filename];
            const stem = filename.replace('.m4a', '');

            // Get date label
            const mLong = filename.match(/Mining_(\d{4})(\d{2})(\d{2})_/);
            const mShort = filename.match(/Mining_(\d{2})(\d{2})_/);
            let fileDateLabel = '未知日期';
            if (mLong) {
                fileDateLabel = `${mLong[1]}年${mLong[2]}月${mLong[3]}日`;
            } else if (mShort) {
                fileDateLabel = `2026年${mShort[1]}月${mShort[2]}日`;
            }

            if (fileDateLabel !== currentDateLabel) {
                currentDateLabel = fileDateLabel;
                appendLines.push(``);
                appendLines.push(`## 📅 ${currentDateLabel}`);
                appendLines.push(``);
            } else {
                // Same day, insert a blank line before this next item
                appendLines.push(``);
            }

            appendLines.push(`**🎵 ${stem}** \`mining:${filename}\``);
            const hashTags = (meta && meta.tags && meta.tags.length > 0)
                ? meta.tags.map(t => `#miningrec/${t.trim()}`).join(' ')
                : '';
            appendLines.push(`**标签**: ${hashTags}`);

            appendLines.push(`![[${filename}]]`);
            appendLines.push(`📝备注:`);
            if (meta && meta.note && meta.note.trim()) {
                appendLines.push(meta.note.trim());
            }
        }

        // Sanitize body end: trim trailing whitespace and ensure it ends with exactly two newlines
        let sanitizedBody = body.trimEnd();
        if (sanitizedBody) {
            sanitizedBody += '\n\n';
        }

        const appendText = appendLines.join('\n').replace(/^\n+/, '');
        const newBody = sanitizedBody + appendText;
        await this.app.vault.modify(file, this.withFooter(newBody, footer, hasFooter));

        return sortedMissing;
    }

    /** Full Rebuild: Overwrites the entire MD file chronologically (oldest to newest),
     *  while carefully parsing and preserving any existing handwritten user notes. */
    async rebuildMdFile(data: MiningData): Promise<string[]> {
        const mdPath = this.getMdPath();
        let content = '';

        const file = this.app.vault.getAbstractFileByPath(mdPath);
        if (file instanceof TFile) {
            content = await this.app.vault.read(file);
        }

        // Separate the protected footer (last `---` and below) from the editable body
        const { body, footer, hasFooter } = this.splitProtectedFooter(content);

        // 1. Parse existing user handwritings (from the editable body only)
        const existingHandwrittenNotes = new Map<string, string>();
        if (body) {
            const re = /^(?:### )?\*?\*?🎵 (Mining_[^\n\r\s*`]+)/gm;
            const matches: { stem: string; index: number }[] = [];
            let match;
            while ((match = re.exec(body)) !== null) {
                matches.push({ stem: match[1].trim(), index: match.index });
            }

            for (let i = 0; i < matches.length; i++) {
                const start = matches[i].index;
                const end = (i + 1 < matches.length) ? matches[i + 1].index : body.length;
                const sectionText = body.slice(start, end);
                const stem = matches[i].stem;

                const noteMarker = "📝备注:";
                const markerIndex = sectionText.indexOf(noteMarker);
                if (markerIndex !== -1) {
                    let noteContent = sectionText.slice(markerIndex + noteMarker.length).trim();
                    noteContent = noteContent.replace(/\s*-+\s*$/, "").trim();
                    if (noteContent && !noteContent.startsWith("（在此直接添加")) {
                        existingHandwrittenNotes.set(stem, noteContent);
                    }
                }
            }
        }

        // 2. Scan physical .m4a files
        const folder = this.settings.miningFolderPath.trim() || 'Mining';
        const folderPrefix = folder.endsWith('/') ? folder : `${folder}/`;
        const physicalFiles = this.app.vault.getFiles()
            .filter(f => f.path.startsWith(folderPrefix) && f.name.endsWith('.m4a'))
            .map(f => f.name);

        if (physicalFiles.length === 0) {
            const welcomeContent = [
                `# 🎵 Mining 录音笔记总览`,
                ``,
                `> 本文档由 Mining Recorder 自动生成和维护。`,
                ``,
                `暂无录音文件。`,
            ].join('\n');
            await this.writeContent(mdPath, this.withFooter(welcomeContent, footer, hasFooter));
            return [];
        }

        // Helper: high-precision timestamp extraction for sorting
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

        // Sort ascending (earliest to latest / oldest first)
        const sortedFiles = [...physicalFiles].sort((a, b) => getComparableTimestamp(a) - getComparableTimestamp(b));

        // 3. Group files by day
        const groups = new Map<string, string[]>();
        for (const filename of sortedFiles) {
            const mLong = filename.match(/Mining_(\d{4})(\d{2})(\d{2})_/);
            const mShort = filename.match(/Mining_(\d{2})(\d{2})_/);

            let label = '未知日期';
            if (mLong) {
                label = `${mLong[1]}年${mLong[2]}月${mLong[3]}日`;
            } else if (mShort) {
                label = `2026年${mShort[1]}月${mShort[2]}日`;
            }

            if (!groups.has(label)) groups.set(label, []);
            groups.get(label)!.push(filename);
        }

        // 4. Construct the beautiful MD content
        const markdownLines: string[] = [];
        markdownLines.push(`# 🎵 Mining 录音笔记总览`);
        markdownLines.push(``);
        markdownLines.push(`> 本文档由 Mining Recorder 自动生成和维护。`);
        markdownLines.push(``);

        const sortedGroupLabels = Array.from(groups.keys()).sort((a, b) => {
            const parseDateLabel = (lbl: string): number => {
                const m = lbl.match(/(\d{4})年(\d{2})月(\d{2})日/);
                if (m) return new Date(`${m[1]}-${m[2]}-${m[3]}`).getTime();
                return 0;
            };
            return parseDateLabel(a) - parseDateLabel(b);
        });

        for (const dateLabel of sortedGroupLabels) {
            markdownLines.push(`## 📅 ${dateLabel}`);
            markdownLines.push(``);

            const files = groups.get(dateLabel)!;
            for (let i = 0; i < files.length; i++) {
                const filename = files[i];
                const meta = data.fileMetadata[filename];
                const stem = filename.replace('.m4a', '');

                markdownLines.push(`**🎵 ${stem}** \`mining:${filename}\``);
                
                const hashTags = (meta && meta.tags && meta.tags.length > 0)
                    ? meta.tags.map(t => `#miningrec/${t.trim()}`).join(' ')
                    : '';
                markdownLines.push(`**标签**: ${hashTags}`);

                markdownLines.push(`![[${filename}]]`);
                markdownLines.push(`📝备注:`);
                
                const preservedHandwrittenNote = existingHandwrittenNotes.get(stem);
                if (preservedHandwrittenNote) {
                    markdownLines.push(preservedHandwrittenNote);
                } else if (meta && meta.note && meta.note.trim()) {
                    markdownLines.push(meta.note.trim());
                }

                if (i < files.length - 1) {
                    markdownLines.push(``);
                }
            }
        }

        const fullContent = this.withFooter(markdownLines.join('\n'), footer, hasFooter);
        await this.writeContent(mdPath, fullContent);

        return sortedFiles;
    }

    /** Return filenames that exist in folder but are not yet in the MD file. */
    async getMissingRecordings(data: MiningData): Promise<string[]> {
        const mdPath = this.getMdPath();
        const file = this.app.vault.getAbstractFileByPath(mdPath);
        if (!(file instanceof TFile)) {
            const folder = this.settings.miningFolderPath.trim() || 'Mining';
            const folderPrefix = folder.endsWith('/') ? folder : `${folder}/`;
            return this.app.vault.getFiles()
                .filter(f => f.path.startsWith(folderPrefix) && f.name.endsWith('.m4a'))
                .map(f => f.name);
        }
        
        const content = await this.app.vault.read(file);
        const existingStems = new Set<string>();
        const re = /^(?:### )?\*?\*?🎵 (Mining_[^\n\r\s*`]+)/gm;
        let match: RegExpExecArray | null;
        while ((match = re.exec(content)) !== null) {
            existingStems.add(match[1].trim());
        }

        const folder = this.settings.miningFolderPath.trim() || 'Mining';
        const folderPrefix = folder.endsWith('/') ? folder : `${folder}/`;
        const physicalFiles = this.app.vault.getFiles()
            .filter(f => f.path.startsWith(folderPrefix) && f.name.endsWith('.m4a'))
            .map(f => f.name);

        return physicalFiles.filter(f => !existingStems.has(f.replace('.m4a', '')));
    }

    private async writeContent(path: string, content: string): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) {
            await this.app.vault.modify(file, content);
        } else {
            const parts = path.split('/');
            if (parts.length > 1) {
                const parentPath = parts.slice(0, -1).join('/');
                if (!(await this.app.vault.adapter.exists(parentPath))) {
                    await this.app.vault.createFolder(parentPath);
                }
            }
            await this.app.vault.create(path, content);
        }
    }
}
