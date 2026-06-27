import { App, Modal } from 'obsidian';
import MiningPlugin, { SyncProgressHooks } from './main';

export class SyncProgressModal extends Modal {
    private logsContainer!: HTMLDivElement;
    private progressTextEl!: HTMLDivElement;
    private progressPercentEl!: HTMLDivElement;
    private progressBarInnerEl!: HTMLDivElement;
    private statusTextEl!: HTMLDivElement;
    private footerBtnEl!: HTMLButtonElement;
    private isSyncing = false;

    constructor(
        app: App,
        private readonly plugin: MiningPlugin
    ) {
        super(app);
        this.modalEl.addClass('mining-sync-progress-modal');
    }

    onOpen() {
        this.render();
        this.startSync();
    }

    onClose() {
        this.contentEl.empty();
    }

    private render() {
        const { contentEl } = this;
        contentEl.empty();

        // 1. Title
        contentEl.createEl('h3', { text: '☁️ Dropbox 同步管理器', cls: 'mining-sync-title' });

        // 2. Progress indicators
        const progressCard = contentEl.createDiv('mining-sync-progress-card');
        
        const textRow = progressCard.createDiv('mining-sync-progress-text-row');
        this.statusTextEl = textRow.createDiv({ text: '● 正在准备同步...', cls: 'mining-sync-status-text syncing' });
        this.progressPercentEl = textRow.createDiv({ text: '0%', cls: 'mining-sync-percent-text' });

        // Progress bar container
        const progressBarBg = progressCard.createDiv('mining-sync-progress-bar-bg');
        this.progressBarInnerEl = progressBarBg.createDiv('mining-sync-progress-bar-inner');

        this.progressTextEl = progressCard.createDiv({ text: '正在扫描本地及云端目录...', cls: 'mining-sync-detail-text' });

        // 3. Logs container label
        contentEl.createEl('p', { text: '实时日志：', cls: 'mining-sync-section-label' });

        // Logs container
        this.logsContainer = contentEl.createDiv('mining-sync-logs-container');

        // 4. Footer
        const footer = contentEl.createDiv('mining-sync-footer');
        this.footerBtnEl = footer.createEl('button', { text: '后台运行', cls: 'mining-btn-primary' });
        this.footerBtnEl.addEventListener('click', () => {
            this.close();
        });
    }

    private async startSync() {
        if (this.isSyncing) return;
        this.isSyncing = true;

        const hooks: SyncProgressHooks = {
            onLog: (msg, type) => {
                const logItem = this.logsContainer.createDiv(`mining-log-item log-${type}`);
                
                const timeStr = new Date().toLocaleTimeString(undefined, { hour12: false });
                logItem.createSpan({ text: `[${timeStr}] `, cls: 'log-time' });
                
                const emoji = type === 'success' ? '🟢 ' : type === 'warn' ? '⚠️ ' : type === 'error' ? '❌ ' : '🌐 ';
                logItem.createSpan({ text: emoji + msg });
                
                // Scroll to bottom
                this.logsContainer.scrollTop = this.logsContainer.scrollHeight;
            },
            onProgress: (current, total, statusText) => {
                const percent = total > 0 ? Math.round((current / total) * 100) : 0;
                
                this.progressPercentEl.setText(`${percent}%`);
                this.progressBarInnerEl.style.width = `${percent}%`;
                this.progressTextEl.setText(statusText);

                if (percent === 100) {
                    this.statusTextEl.setText('● 同步已完成');
                    this.statusTextEl.removeClass('syncing');
                    this.statusTextEl.addClass('success');
                }
            }
        };

        try {
            await this.plugin.syncFromDropbox(hooks);
            
            // Sync success
            this.statusTextEl.setText('● 同步成功完成');
            this.statusTextEl.removeClass('syncing');
            this.statusTextEl.addClass('success');
            this.progressBarInnerEl.style.width = '100%';
            this.progressPercentEl.setText('100%');
            this.footerBtnEl.setText('关闭');
        } catch (e) {
            // Sync failed
            this.statusTextEl.setText('● 同步遇到错误');
            this.statusTextEl.removeClass('syncing');
            this.statusTextEl.addClass('error');
            
            const logItem = this.logsContainer.createDiv('mining-log-item log-error');
            const timeStr = new Date().toLocaleTimeString(undefined, { hour12: false });
            logItem.createSpan({ text: `[${timeStr}] `, cls: 'log-time' });
            logItem.createSpan({ text: `❌ 同步失败终止: ${(e as Error).message}` });
            this.logsContainer.scrollTop = this.logsContainer.scrollHeight;

            this.footerBtnEl.setText('关闭');
        } finally {
            this.isSyncing = false;
        }
    }
}
