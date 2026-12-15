# EveryDayGame · 脑洞小游戏收藏馆

> 收集有趣的互联网点子与日常脑洞，用 AI 打磨成有一定完成度的纯静态 HTML 小游戏合集。  
> **免登录 · 匿名访问 · 打开即玩 · 附每一款作品的灵感溯源截图。**

## 特性概览

- **零构建纯静态架构**：原生 HTML / CSS / ES Modules，推送到 `main` 即可直接由 GitHub Pages 静态托管，无后端、无数据库、无评论与登录打扰。
- **双主题策展配色**：
  - **明亮配色（美术馆暖白策展风）**：暖白纸底 `#F7F6F2` + 纯白卡片 `#FFFFFF` + 炭墨主字 `#1A1918` + 朱砂强调 `#E04F26`
  - **夜间配色（暗室暖炭策展风）**：哑光暖炭 `#131312` + 暗室卡片 `#1C1B19` + 暖象牙字 `#F2EFE9` + 暖朱砂 `#EC633B`
- **沉浸游玩舞台**：详情页左栏为自适应 HTML5 / Canvas / Three.js 舞台，内置**重开 (`R`)**、**静音 (`M`)**、**独立窗口**、**复制分享链接**与**全屏 (`F`)**。
- **截图优先的灵感归档**：支持直接把原帖截图放进游戏目录的 `inspiration/` 文件夹，自动收录并在详情页右侧以相框展示，支持**灯箱放大 (`Lightbox`)**与夜间轻柔降眩。
- **匿名本机体验增强**：仅通过 `localStorage` 在本机记录主题偏好与「已玩过 / 最近游玩」历史，配合 `⌘K` / `Ctrl+K` 快捷搜索（支持穿透检索灵感原句与作者）。

---

## 目录结构

```text
EveryDayGame/
├── index.html                  # 主站入口（首页陈列 + 详情游玩页 SPA）
├── .nojekyll                   # 禁用 GitHub Pages Jekyll 构建
├── package.json                # 脚本入口（零第三方依赖）
├── assets/
│   ├── css/
│   │   ├── tokens.css          # 明亮 / 夜间双主题设计变量
│   │   └── app.css             # 全站布局、详情舞台与灯箱样式
│   ├── js/
│   │   ├── app.js              # 路由、筛选、搜索、灯箱与快捷键
│   │   ├── stage.js            # iframe 舞台、全屏与宿主通信桥
│   │   ├── store.js            # 匿名 localStorage 偏好与记录
│   │   └── utils.js            # 工具函数
│   └── img/favicon.svg
├── games/
│   ├── registry.json           # 全局作品清单（由 npm run sync 自动生成）
│   ├── _template/              # 新游戏标准模板
│   ├── 001-microwave-paradox/  # 示例作品 #01（单张灵感截图）
│   └── 002-office-escape/      # 示例作品 #02（多张灵感截图自动发现）
├── scripts/
│   ├── dev.mjs                 # 零依赖本地静态开发服务器
│   ├── build-registry.mjs      # 扫描校验 meta.json 并生成 registry.json
│   └── new-game.mjs            # 一键初始化新游戏目录脚手架
└── docs/
    └── GAME_SPEC.md            # 新游戏扩展格式与接入规范（必读）
```

---

## 快速开始

> 仅需 Node.js `>= 18`，无需 `npm install`。

```bash
# 本地启动预览（默认 http://127.0.0.1:4173/）
npm run dev

# 一键新建一款小游戏脚手架
npm run new-game -- 003-my-idea --title "我的新脑洞" --platform "贴吧"

# 校验所有游戏目录并重新生成 games/registry.json
npm run sync

# 仅校验不写入（适合提交前检查）
npm run validate
```

详细的后续新游戏目录结构、`meta.json` 字段说明、灵感截图放置方式及 AI 协作规范，请阅读：  
👉 [`docs/GAME_SPEC.md`](./docs/GAME_SPEC.md)

---

## 示例作品说明

仓库初始化时内置了 2 款可实际游玩的示例作品（`001-microwave-paradox`、`002-office-escape`），方便你立刻验证首页筛选、详情游玩、全屏、静音同步、双主题与灵感截图灯箱效果。  
当你准备好上架自己的正式作品时，直接删除这两个文件夹并执行 `npm run sync` 即可清空。
