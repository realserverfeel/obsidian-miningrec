import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type MiningPlugin from './main';
import { DropboxClient } from './DropboxClient';

export class MiningSettingsTab extends PluginSettingTab {
    constructor(app: App, private readonly plugin: MiningPlugin) {
        super(app, plugin);
    }

    display(): void {
        const { containerEl } = this;
        containerEl.empty();

        containerEl.createEl('h2', { text: 'Mining Recorder Sync' });

        // ── Folder path ───────────────────────────────────
        new Setting(containerEl)
            .setName('Mining 文件夹路径')
            .setDesc('Vault 内 Mining 文件夹的相对路径（Dropbox 同步的文件夹）')
            .addText(text =>
                text
                    .setPlaceholder('Mining')
                    .setValue(this.plugin.settings.miningFolderPath)
                    .onChange(async value => {
                        this.plugin.settings.miningFolderPath = value.trim() || 'Mining';
                        await this.plugin.saveSettings();
                    })
            );

        // ── MD file name ──────────────────────────────────
        new Setting(containerEl)
            .setName('MD 笔记文件名')
            .setDesc('存放所有录音 block 的 Markdown 文件')
            .addText(text =>
                text
                    .setPlaceholder('MiningNotes.md')
                    .setValue(this.plugin.settings.mdFileName)
                    .onChange(async value => {
                        this.plugin.settings.mdFileName = value.trim() || 'MiningNotes.md';
                        await this.plugin.saveSettings();
                    })
            );

        containerEl.createEl('hr');

        // ── Open manager ──────────────────────────────────
        new Setting(containerEl)
            .setName('总管理器')
            .setDesc('可视化管理所有录音的标签与备注，并同步到 MD 文件')
            .addButton(btn =>
                btn
                    .setButtonText('打开管理器')
                    .setCta()
                    .onClick(() => {
                        this.plugin.activateView();
                    })
            );

        // ── Sync button ───────────────────────────────────
        new Setting(containerEl)
            .setName('一键同步录音（从 Dropbox）')
            .setDesc('一键从 Dropbox 下载新录音和 JSON 数据，并自动增量追加至 MD 笔记最尾部')
            .addButton(btn =>
                btn.setButtonText('立即同步').onClick(async () => {
                    await this.plugin.syncFromDropbox();
                })
            );

        // ── Rebuild button ─────────────────────────────────
        new Setting(containerEl)
            .setName('全量重建 MD 笔记')
            .setDesc('基于本地文件和 JSON 重新扫描并构建正序时间轴，完整合并手写备注')
            .addButton(btn =>
                btn.setButtonText('立即重建').onClick(async () => {
                    const data = await this.plugin.jsonManager.read();
                    const files = await this.plugin.mdManager.rebuildMdFile(data);
                    new Notice(
                        files.length > 0 ? `已重建并正序排列 ${files.length} 条录音` : '重建完成，无录音'
                    );
                })
            );

        containerEl.createEl('hr');
        containerEl.createEl('h3', { text: '☁️ Dropbox 同步' });

        // ── App Key ───────────────────────────────────────
        new Setting(containerEl)
            .setName('Dropbox App Key')
            .setDesc('在 dropbox.com/developers/apps 创建 App 后获取（Redirect URI 填 obsidian://mining-dropbox-auth）')
            .addText(text =>
                text
                    .setPlaceholder('粘贴你的 App Key')
                    .setValue(this.plugin.settings.dropboxAppKey)
                    .onChange(async value => {
                        this.plugin.settings.dropboxAppKey = value.trim();
                        await this.plugin.saveSettings();
                    })
            );

        // ── Connection status + auth button ───────────────
        const isConnected = !!this.plugin.settings.dropboxAccessToken;
        new Setting(containerEl)
            .setName('连接状态')
            .setDesc(isConnected ? '✅ 已连接 Dropbox' : '❌ 未连接')
            .addButton(btn => {
                if (isConnected) {
                    btn.setButtonText('断开连接')
                        .setWarning()
                        .onClick(async () => {
                            this.plugin.settings.dropboxAccessToken = '';
                            this.plugin.settings.dropboxRefreshToken = '';
                            await this.plugin.saveSettings();
                            this.display();
                            new Notice('已断开 Dropbox 连接');
                        });
                } else {
                    btn.setButtonText('授权连接')
                        .setCta()
                        .onClick(async () => {
                            const appKey = this.plugin.settings.dropboxAppKey.trim();
                            if (!appKey) {
                                new Notice('请先填写 App Key');
                                return;
                            }
                            const verifier = DropboxClient.generateVerifier();
                            const challenge = await DropboxClient.generateChallenge(verifier);
                            this.plugin.settings.dropboxPkceVerifier = verifier;
                            await this.plugin.saveSettings();
                            const url = DropboxClient.buildAuthUrl(appKey, challenge);
                            window.open(url, '_blank');
                            new Notice('请在浏览器中完成授权，授权后 Obsidian 会自动收到回调');
                        });
                }
            });

        // ── Sync from Dropbox ─────────────────────────────
        new Setting(containerEl)
            .setName('从 Dropbox 同步')
            .setDesc('下载所有录音文件和 JSON 到 vault（只下载本地不存在的文件）')
            .addButton(btn =>
                btn.setButtonText('立即同步').setCta().onClick(async () => {
                    await this.plugin.syncFromDropbox();
                })
            );
    }
}
