import { Plugin, TFile, Notice, normalizePath, WorkspaceLeaf } from 'obsidian';
import { MiningSettings, DEFAULT_SETTINGS } from './settings';
import { JsonManager } from './JsonManager';
import { MdManager } from './MdManager';
import { EditModal } from './EditModal';
import { MiningView, MINING_VIEW_TYPE, ConfirmationModal } from './MiningView';
import { MiningSettingsTab } from './SettingsTab';
import { DropboxClient } from './DropboxClient';
import { buildLivePreviewExtension } from './LivePreviewExtension';
import { SyncProgressModal } from './SyncProgressModal';

export interface SyncProgressHooks {
    onLog: (msg: string, type: 'info' | 'success' | 'warn' | 'error') => void;
    onProgress: (current: number, total: number, statusText: string) => void;
}

export default class MiningPlugin extends Plugin {
    settings!: MiningSettings;
    jsonManager!: JsonManager;
    mdManager!: MdManager;

    async onload() {
        await this.loadSettings();

        this.jsonManager = new JsonManager(this.app, this.settings);
        this.mdManager = new MdManager(this.app, this.settings);

        // ── Live Preview extension ────────────────────────
        this.registerEditorExtension(buildLivePreviewExtension(this));

        // ── Register Mining View ─────────────────────────
        this.registerView(
            MINING_VIEW_TYPE,
            (leaf) => new MiningView(leaf, this)
        );

        // ── Ribbon ──────────────────────────────────────
        this.addRibbonIcon('audio-file', '打开 Mining 管理器', () => {
            this.activateView();
        });

        // ── Inline button: `mining:filename.m4a` ─────────
        this.registerMarkdownPostProcessor((element) => {
            element.querySelectorAll('code').forEach(codeEl => {
                const text = (codeEl.textContent ?? '').trim();
                if (!text.startsWith('mining:')) return;

                const filename = text.slice('mining:'.length).trim();
                if (!filename.endsWith('.m4a')) return;

                const btn = document.createElement('button');
                btn.className = 'mining-inline-btn';
                btn.title = '编辑录音信息';
                btn.innerHTML = '✏️';
                btn.addEventListener('click', () => {
                    new EditModal(this.app, filename, this.jsonManager, () => {
                        this.activateView();
                    }).open();
                });

                codeEl.replaceWith(btn);
            });
        });

        // ── Settings tab ──────────────────────────────────
        this.addSettingTab(new MiningSettingsTab(this.app, this));

        // ── Commands ──────────────────────────────────────
        this.addCommand({
            id: 'open-mining-manager',
            name: '打开 Mining 管理器',
            callback: () => this.activateView(),
        });

        this.addCommand({
            id: 'sync-all',
            name: '一键同步（从 Dropbox 拉取并更新 MD）',
            callback: () => this.syncFromDropbox(),
        });

        this.addCommand({
            id: 'rebuild-mining-notes',
            name: '全量重建 MD 笔记（基于本地文件与 JSON 重构时间轴）',
            callback: () => this.confirmAndRebuildMd(),
        });

        // ── Auto-append when JSON changes ─────────────────
        this.registerEvent(
            this.app.vault.on('modify', async (file: TFile) => {
                if (file.path.endsWith('mining_data.json')) {
                    const data = await this.jsonManager.read();
                    await this.mdManager.appendNewRecordings(data);
                }
            })
        );

        // ── Dropbox OAuth callback handler ────────────────
        this.registerObsidianProtocolHandler('mining-dropbox-auth', async (params) => {
            const code = params['code'];
            const verifier = this.settings.dropboxPkceVerifier;
            if (!code || !verifier || !this.settings.dropboxAppKey) {
                new Notice('❌ Dropbox 认证失败：缺少参数');
                return;
            }
            try {
                const tokens = await DropboxClient.exchangeCode(
                    code, verifier, this.settings.dropboxAppKey
                );
                this.settings.dropboxAccessToken = tokens.accessToken;
                this.settings.dropboxRefreshToken = tokens.refreshToken;
                this.settings.dropboxPkceVerifier = '';
                await this.saveSettings();
                new Notice('✅ Dropbox 已连接！现在可以同步文件了。');
            } catch (e) {
                console.error('[MiningSync] OAuth exchange failed', e);
                new Notice('❌ Dropbox 认证失败，请重试');
            }
        });

    }

    getDropboxClient(): DropboxClient | null {
        if (!this.settings.dropboxAccessToken || !this.settings.dropboxAppKey) return null;
        return new DropboxClient(
            this.settings.dropboxAppKey,
            this.settings.dropboxAccessToken,
            this.settings.dropboxRefreshToken,
            async (newToken) => {
                this.settings.dropboxAccessToken = newToken;
                await this.saveSettings();
            }
        );
    }

    async syncFromDropbox(hooks?: SyncProgressHooks): Promise<void> {
        if (!hooks) {
            new SyncProgressModal(this.app, this).open();
            return;
        }

        const client = this.getDropboxClient();
        if (!client) {
            hooks.onLog('未连接 Dropbox，请先在设置中配置', 'error');
            throw new Error('未连接 Dropbox');
        }

        const folder = this.settings.miningFolderPath;
        hooks.onProgress(0, 100, '正在连接并自检云端目录...');
        hooks.onLog('正在连接并自检云端目录...', 'info');

        try {
            // 1. Ensure local folder exists
            if (!(await this.app.vault.adapter.exists(folder))) {
                await this.app.vault.createFolder(folder);
                hooks.onLog(`已自动创建本地存储文件夹: ${folder}`, 'success');
            }

            // 2. Download mining_data.json if remote is newer
            const jsonLocalPath = `${folder}/mining_data.json`;
            hooks.onLog('正在检查云端 /mining_data.json 元数据...', 'info');
            const remoteResult = await client.getServerModified('/mining_data.json');
            console.log('[MiningSync] remote JSON result:', remoteResult);
            if ('error' in remoteResult) {
                hooks.onLog(`无法读取 Dropbox 文件元数据: ${remoteResult.error}`, 'error');
                throw new Error('读取云端元数据失败');
            }
            const remoteTs = remoteResult.ts;

            let jsonDownloaded = false;
            let shouldDownload = true;
            if (await this.app.vault.adapter.exists(jsonLocalPath)) {
                const stat = await this.app.vault.adapter.stat(jsonLocalPath);
                if (stat && stat.mtime >= remoteTs) shouldDownload = false;
            }
            if (shouldDownload) {
                hooks.onLog('发现云端 mining_data.json 有更新，正在下载...', 'info');
                const downloadResult = await client.downloadText('/mining_data.json');
                console.log('[MiningSync] download result:', 'error' in downloadResult ? downloadResult.error : `text length: ${downloadResult.text.length}`);
                if ('text' in downloadResult) {
                    await this.app.vault.adapter.write(jsonLocalPath, downloadResult.text);
                    hooks.onLog('成功下载最新 mining_data.json 配置文件', 'success');
                    jsonDownloaded = true;
                } else {
                    hooks.onLog(`mining_data.json 配置文件下载失败: ${downloadResult.error}`, 'error');
                    throw new Error('配置文件下载失败');
                }
            } else {
                hooks.onLog('本地 mining_data.json 配置文件已是最新', 'success');
            }

            // 3. Download missing .m4a files
            hooks.onLog('正在扫描云端音频列表...', 'info');
            const remoteFiles = (await client.listFiles()).filter(f => f.endsWith('.m4a'));
            hooks.onLog(`扫描完成，云端共发现 ${remoteFiles.length} 个音频文件`, 'info');

            let downloaded = 0;
            const toDownload: string[] = [];
            for (const filename of remoteFiles) {
                const localPath = `${folder}/${filename}`;
                if (!(await this.app.vault.adapter.exists(localPath))) {
                    toDownload.push(filename);
                }
            }

            if (toDownload.length === 0) {
                hooks.onLog('所有云端音频在本地均已存在，无需下载！', 'success');
                hooks.onProgress(100, 100, '音频全部对齐完成');
            } else {
                hooks.onLog(`发现 ${toDownload.length} 个本地缺失的音频文件，准备下载...`, 'info');
                for (let i = 0; i < toDownload.length; i++) {
                    const filename = toDownload[i];
                    hooks.onProgress(i, toDownload.length, `正在下载 (${i + 1}/${toDownload.length}): ${filename}`);
                    hooks.onLog(`[${i + 1}/${toDownload.length}] 正在下载: ${filename}...`, 'info');

                    const data = await client.downloadBinary(`/${filename}`);
                    if (data) {
                        await this.app.vault.adapter.writeBinary(`${folder}/${filename}`, data);
                        hooks.onLog(`[${i + 1}/${toDownload.length}] 成功下载: ${filename}`, 'success');
                        downloaded++;
                    } else {
                        hooks.onLog(`[${i + 1}/${toDownload.length}] 下载失败: ${filename}，将跳过并继续`, 'warn');
                    }
                }
                hooks.onProgress(toDownload.length, toDownload.length, '音频下载完成');
            }

            // 4. Update the local MD file incrementally based on newly synced files and JSON
            hooks.onLog('正在对齐并增量更新本地 MD 笔记...', 'info');
            const data = await this.jsonManager.read();
            const added = await this.mdManager.appendNewRecordings(data);
            if (added.length > 0) {
                hooks.onLog(`成功将 ${added.length} 条新录音增量追加到笔记尾部！`, 'success');
            } else {
                hooks.onLog('MD 笔记中所有录音均已对齐，无需更新。', 'success');
            }
            hooks.onLog(`🎉 同步完美结束！共下载 ${downloaded} 个新音频，同步 ${added.length} 条录音。`, 'success');
        } catch (e) {
            console.error('[MiningSync] Sync failed', e);
            throw e;
        }
    }

    /** Open an Obsidian confirmation modal before doing the destructive full rebuild. */
    confirmAndRebuildMd() {
        new ConfirmationModal(
            this.app,
            '全量重建 MD 笔记',
            '此操作会基于本地文件与 JSON 重新构建整个录音时间轴，覆盖现有正文内容（手写备注会尽量合并保留，底部最后一个 --- 分隔线及其下方的元数据会原样保留）。\n\n此操作不可撤销，确定继续吗？',
            async () => {
                const data = await this.jsonManager.read();
                const files = await this.mdManager.rebuildMdFile(data);
                new Notice(files.length > 0 ? `已成功重建并正序排列 ${files.length} 条录音的时间轴` : '重建完成，无录音文件');
            }
        ).open();
    }

    async activateView() {
        const { workspace } = this.app;
        let leaf: WorkspaceLeaf | undefined = workspace.getLeavesOfType(MINING_VIEW_TYPE)[0];
        if (!leaf) {
            leaf = workspace.getLeaf('tab');
            await leaf.setViewState({ type: MINING_VIEW_TYPE, active: true });
        }
        if (leaf) workspace.revealLeaf(leaf);
    }

    async loadSettings() {
        const settingsPath = normalizePath('_miningrec/data.json');
        let data: Partial<MiningSettings> = {};
        if (await this.app.vault.adapter.exists(settingsPath)) {
            try {
                data = JSON.parse(await this.app.vault.adapter.read(settingsPath));
            } catch { /* corrupted, fall through */ }
        } else {
            data = await this.loadData() as Partial<MiningSettings> || {};
            // Auto-migrate: write to new location immediately
            const dir = '_miningrec';
            if (!(await this.app.vault.adapter.exists(dir))) {
                await this.app.vault.createFolder(dir);
            }
            await this.app.vault.adapter.write(settingsPath, JSON.stringify(data, null, 2));
        }
        this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
    }

    async saveSettings() {
        const settingsPath = normalizePath('_miningrec/data.json');
        const dir = '_miningrec';
        if (!(await this.app.vault.adapter.exists(dir))) {
            await this.app.vault.createFolder(dir);
        }
        await this.app.vault.adapter.write(settingsPath, JSON.stringify(this.settings, null, 2));
        this.jsonManager = new JsonManager(this.app, this.settings);
        this.mdManager = new MdManager(this.app, this.settings);
    }
}
