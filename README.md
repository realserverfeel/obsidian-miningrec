# Mining Recorder Sync — Obsidian Plugin

一款 Obsidian 插件，用于同步和管理 Mining Recorder 录音文件、标签与笔记。

## 功能

- **Dropbox 同步**：通过 OAuth2 PKCE 认证连接 Dropbox，一键拉取录音文件（.m4a）和 JSON 元数据
- **录音管理器视图**：可视化管理所有录音的标签与备注，支持搜索、筛选
- **标签系统**：支持全局标签池管理、单文件标签添加/移除、全局重命名/删除
- **Markdown 时间轴笔记**：自动生成并维护按日期分组的录音笔记，支持增量追加和全量重建
- **Live Preview 内联按钮**：在编辑模式下，`mining:filename.m4a` 代码块会渲染为可点击的编辑按钮
- **同步进度弹窗**：实时显示同步日志和进度条

## 开发

```bash
npm install
npm run dev    # 开发模式（watch）
npm run build  # 生产构建
```

## 项目结构

```
src/
├── main.ts                 # 插件入口，注册命令、视图、事件
├── settings.ts             # 设置接口与默认值
├── types.ts                # 数据类型定义
├── DropboxClient.ts        # Dropbox API 客户端（OAuth PKCE + 文件操作）
├── JsonManager.ts          # mining_data.json 读写与标签操作
├── MdManager.ts            # Markdown 笔记生成（增量追加 / 全量重建）
├── MiningView.ts           # 管理器视图 UI（搜索、列表、标签管理弹窗）
├── EditModal.ts            # 单条录音编辑弹窗（标签+备注）
├── SettingsTab.ts          # 设置页
├── SyncProgressModal.ts    # 同步进度弹窗
└── LivePreviewExtension.ts # CodeMirror 扩展（内联按钮渲染）
```

## 数据模型

- `mining_data.json`：存储所有录音的元数据（标签、备注、修改时间）和全局标签池
- `MiningNotes.md`：按日期分组的录音时间轴笔记文件

## 配置

在 Obsidian 设置 → Mining Recorder Sync 中配置：
- Mining 文件夹路径（默认 `Mining`）
- MD 笔记文件名（默认 `MiningNotes.md`）
- Dropbox App Key（需在 Dropbox Developer Console 创建应用）
