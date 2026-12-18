# EveryDayGame · 公益脑洞档案库

> 遵循 **MIT 开源协议** 的公益静态小游戏档案库。  
> 收集网友的奇思妙想，用 AI 与代码打磨成**免登录、无广告、打开即玩**的纯静态 HTML 小游戏，并保留每一款作品的灵感档案。

- **开源仓库**：[space-spacee-clamation/EveryDayGame](https://github.com/space-spacee-clamation/EveryDayGame)
- **开源协议**：MIT License (`Copyright (c) 2026 空格空格感叹号`)

---

## 设计与架构特性

- **交互式三维毛玻璃档案库 + 平铺总览双模式（Three.js）**：
  - 全屏 WebGL 三维挂式档案长廊，错位顶部索引耳标、高分屏动态 Canvas 档案面板、极简导轨与微尘氛围。
  - 临界阻尼弹簧物理 + 速度驱动行波上下起伏 + 聚焦档案自动高位抽出，支持滚轮、拖拽划动、点击拾取与方向键翻阅。
  - **平铺总览 → 3D 单独抽出**：顶栏一键切换「3D 档案 / 平铺总览」（快捷键 `G`），平铺模式下可快速浏览全部档案，点击任意一张后自动切回 3D 档案廊并以波浪动效将其单独拎出聚焦。
  - **3D 侧边灵感档案面板**：选中任意作品时，右侧悬浮毛玻璃面板直接呈现**原帖截图（支持点开灯箱放大）、网友原始主点子、出处署名、简介与启动游玩入口**；虚位以待槽位则保留纯净站内展示，不强制跳转外链。
- **建筑感暖单色双主题 × 双层毛玻璃**：
  - **炭黑 × 烟熏棕褐（默认暗色）**：哑光炭黑空间 `#11100F`、温润棕褐高光 `#B8A38D`、骨白文字 `#F1ECE4` 与通透毛玻璃浮层。
  - **灰白 × 暖砂石（亮色切换）**：暖石膏灰白 `#EAE5DD`、深咖炭墨 `#1A1816` 与柔和暖褐点缀 `#7A6A5B`。
- **沉浸毛玻璃游玩舞台**：
  - 点击已发布作品即可在毛玻璃剧场层即刻游玩（同时自动暂停后台 3D 渲染以释放全部 GPU/CPU 性能）。
  - 内置**重开**、**静音**、**独立窗口**、**全屏**、**欢乐豆余额入口**与可收放的侧边**灵感档案**面板，支持原帖截图自动收录与全屏灯箱放大，并完整保留 `?game=<slug>` 深链与 `EDG_*` 宿主通信协议。
- **「欢乐豆」公益本地货币 & 游戏内购接口（零真钱、点击就送）**：
  - 顶栏与舞台栏常驻毛玻璃「欢乐豆」余额胶囊，数据全部存在访问者本地 `localStorage`（新访客初始 1,000 豆），支持跨标签页实时同步与收支流水记录。
  - 点击即可打开「欢乐豆补给中心」，内置快捷 `+1,000 豆` 与多档 `¥0` 公益免费大礼包，无限次点击即到账。
  - 提供开箱即用的游戏侧内购 SDK（`assets/js/edg-sdk.js`），支持**游戏发豆奖励（`earn`）**、**统一内购确认弹窗（`purchase`，支持消耗品/永久解锁与余额不足一键免费补豆）**、**高频快捷扣豆（`spend`）**与**呼出免费领豆窗口（`openFreeShop`）**。
- **零构建纯静态自包含**：
  - 原生 HTML / CSS / ES Modules + 本地内置 Three.js (`v0.170.0`)，全部采用相对路径，离线可运行，推送至 `main` 即可直接托管于 GitHub Pages 子路径。

---

## 当前开馆状态

仓库以**纯净 0 演示作品**状态启程：`games/registry.json` 当前为空列表，首页三维档案库将直接展示 `#001`–`#012` **虚位以待**档案位，等待第一位网友的脑洞成为 `#01` 号正式馆藏！

---

## 目录结构

```text
EveryDayGame/
├── index.html                               # 主站入口（三维档案库 + 毛玻璃游玩舞台）
├── .nojekyll                                # 禁用 GitHub Pages Jekyll 构建
├── LICENSE                                  # MIT License
├── package.json                             # 本地预览与索引同步脚本（零第三方依赖）
├── assets/
│   ├── css/
│   │   ├── tokens.css                       # 炭黑 / 砂石双主题单色与毛玻璃设计变量
│   │   └── app.css                          # 悬浮 HUD、索引条、舞台与灯箱样式
│   ├── js/
│   │   ├── archive-scene.js                 # Three.js 三维档案库与弹簧行波物理引擎
│   │   ├── app.js                           # 主控调度、深链路由、舞台、钱包弹窗与灯箱
│   │   ├── stage.js                         # iframe 舞台、全屏与 EDG 宿主/内购通信桥
│   │   ├── wallet.js                        # 「欢乐豆」本地虚拟货币、道具解锁与流水账单
│   │   ├── edg-sdk.js                       # 游戏侧开箱即用内购 & 宿主通信 SDK
│   │   ├── store.js                         # 本地主题与静音偏好（localStorage）
│   │   └── utils.js                         # 格式化与相对路径解析工具
│   ├── vendor/
│   │   └── three.module.min.js              # 本地内置 Three.js v0.170.0 ESM
│   └── img/
│       └── favicon.svg                      # 暖单色档案图标
├── games/
│   ├── registry.json                        # 自动生成的作品索引（由 npm run sync 同步）
│   └── _template/                           # 新游戏标准脚手架模板
├── scripts/
│   ├── dev.mjs                              # 零依赖本地静态开发服务器
│   ├── build-registry.mjs                   # 扫描校验 meta.json 并更新 registry.json
│   └── new-game.mjs                         # 一键初始化新游戏目录脚手架
└── docs/
    └── GAME_SPEC.md                         # 新游戏接入与宿主通信规范
```

---

## 快速开始

> 仅需 Node.js `>= 18`，无需 `npm install`。

```bash
# 本地启动预览（默认 http://127.0.0.1:4173/）
npm run dev

# 一键初始化第一款新游戏脚手架
npm run new-game -- 001-my-idea --title "我的新脑洞" --platform "GitHub"

# 校验所有游戏目录并重新生成 games/registry.json
npm run sync

# 仅校验不写入（提交前检查）
npm run validate
```

详细的新游戏目录规范、`meta.json` 字段说明、灵感截图放置方式及宿主通信协议，请参阅 [`docs/GAME_SPEC.md`](./docs/GAME_SPEC.md)。
