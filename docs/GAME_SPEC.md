# EveryDayGame 新游戏接入与扩展规范（GAME SPEC v1）

本文档定义了向 **EveryDayGame** 添加新 HTML 小游戏的标准目录结构、元数据格式、灵感截图规范与宿主通信协议。  
**给人和 AI 共用**：每次让 AI 打磨一款新小游戏时，直接让它阅读本规范即可产出「零改动直接上线」的标准目录。

---

## 1. 目录结构规范

每个游戏必须完全自包含在 `games/<slug>/` 目录下，互不干扰，删除目录即可下架。

```text
games/
├── registry.json                # 自动生成的全局作品索引（勿手工乱改，运行 npm run sync 更新）
├── _template/                   # 标准模板（以下划线开头，不会出现在线上页面）
└── 003-your-game-slug/          # ← 新游戏目录（slug 必须与目录名完全一致）
    ├── meta.json                # 【必填】游戏信息、玩法说明与灵感来源清单
    ├── index.html               # 【必填】小游戏入口（默认 index.html，可配其他相对路径）
    ├── cover.webp               # 【必填】16:9 封面图（支持 .webp / .png / .jpg / .svg）
    ├── preview.webp             # 【选填】首页悬停动态预览图（支持 .webp / .gif）
    ├── inspiration/             # 【推荐】直接丢原帖/灵感截图（支持多张 .png / .jpg / .webp / .gif / .svg）
    │   ├── 01.png
    │   └── 02.png
    └── assets/                  # 【选填】该游戏私有的脚本、贴图、音效、3D 模型等
```

### 命名规则
- **目录名 / `slug`**：全小写字母、数字和短横线（正则 `^[a-z0-9][a-z0-9-]{1,63}$`），推荐采用 **`三位编号-英文短名`**，如 `003-cyber-woodfish`、`004-elevator-smoke`。
- **草稿与隐藏目录**：目录名以 `_` 或 `.` 开头，或在 `meta.json` 中设置 `"draft": true` 时，`npm run sync` 会自动跳过，不会发布到首页。

---

## 2. `meta.json` 字段规范

### 完整示例

```json
{
  "slug": "003-cyber-woodfish",
  "issue": 3,
  "draft": false,
  "title": "赛博功德敲木鱼 2.0",
  "summary": "敲击机械木鱼积攒赛博功德，解锁离谱法宝的放置解压小游戏。",
  "createdAt": "2026-12-20",
  "duration": "2-3分钟",
  "tech": "HTML5 Canvas",
  "aspectRatio": "16 / 9",
  "entry": "index.html",
  "cover": "cover.png",
  "preview": "",
  "tags": ["放置", "解压", "赛博"],
  "howToPlay": "点击屏幕中央木鱼积攒功德值。\n功德满额后可在底部解锁自动敲击器与奇葩皮肤。",
  "controls": [
    { "keys": "鼠标左键 / 敲击", "action": "敲木鱼" },
    { "keys": "Space", "action": "高速连击" }
  ],
  "inspiration": {
    "platform": "小红书",
    "author": "@脑洞大师",
    "date": "2026-12-18",
    "sourceUrl": "https://example.com/post/123",
    "quote": "功德满级之前，不允许有任何情绪波动。",
    "note": "加了一点机械齿轮手感和随机弹幕反馈。",
    "screenshots": []
  }
}
```

### 字段说明表

| 字段 | 必填 | 类型 | 说明 |
| --- | :---: | --- | --- |
| `slug` | 是 | `string` | 唯一标识，必须与所在目录名完全一致 |
| `issue` | 是 | `number` | 正整数期号（`1, 2, 3...`），全站不可重复；首页默认按期号倒序展示 |
| `draft` | 否 | `boolean` | 设为 `true` 时不收录进 `registry.json`，适合开发中半成品 |
| `title` | 是 | `string` | 游戏标题，建议 4~18 字 |
| `summary` | 是 | `string` | 一句话简介（首页卡片与详情页摘要，建议 20~50 字） |
| `createdAt` | 是 | `string` | 发布日期，格式 `YYYY-MM-DD` |
| `duration` | 否 | `string` | 预计单局体验时长，默认 `"2-3分钟"` |
| `tech` | 否 | `string` | 技术标签，如 `"HTML5 Canvas"`、`"Three.js"`、`"DOM / CSS"` |
| `aspectRatio` | 否 | `string` | 舞台容器默认纵横比，默认 `"16 / 9"`（竖屏或方屏可配 `"4 / 3"`、`"1 / 1"` 等） |
| `entry` | 否 | `string` | 入口 HTML 相对路径，默认 `"index.html"` |
| `cover` | 否 | `string` | 封面图相对路径；留空时自动按 `cover.webp -> png -> jpg -> jpeg -> svg` 查找 |
| `preview` | 否 | `string` | 悬停动态预览路径；留空时自动查找 `preview.webp` / `preview.gif` |
| `tags` | 否 | `string[]` | 2~4 个玩法/风格标签，参与全局搜索与快捷筛选 |
| `howToPlay` | 否 | `string` | 玩法规则说明，支持 `\n` 换行 |
| `controls` | 否 | `{ keys, action }[]` | 按键胶囊提示列表，展示在详情页右侧玩法区 |
| `inspiration.platform` | 否 | `string` | 灵感来源平台（如 `贴吧`、`B站`、`微博`、`小红书`、`知乎`、`原创`），自动生成首页筛选胶囊 |
| `inspiration.author` | 否 | `string` | 原作者署名（如 `@某某`），留空则不显示 |
| `inspiration.date` | 否 | `string` | 原帖日期，如 `2026-12-18` |
| `inspiration.sourceUrl` | 否 | `string` | 原帖外链（留空则隐藏「查看原帖 ↗」按钮） |
| `inspiration.quote` | 否 | `string` | 灵感原句摘录（会展示在首页卡片底部并支持关键词搜索） |
| `inspiration.note` | 否 | `string` | 作者创作手记 / 改版说明 |
| `inspiration.screenshots` | 否 | `(string \| { src, caption })[]` | **留空 `[]` 或省略时，自动扫描 `inspiration/` 下所有图片！** 若需指定顺序或给每张图加图注，可显式填写 |

---

## 3. 灵感截图与图片素材规范

1. **直接丢图，零配置接入**  
   把截取好的原帖图片（`.png` / `.jpg` / `.webp` / `.gif`）直接粘贴进 `games/<slug>/inspiration/` 目录，按顺序命名（如 `01.png`、`02.png`），运行 `npm run sync` 即可自动收录。
2. **多图与灯箱放大**  
   详情页右侧会以「档案馆相框」展示所有灵感截图，点击任意截图自动打开全屏灯箱（支持键盘 `←` / `→` 切换与 `Esc` 关闭）。
3. **明暗主题护眼适配**  
   大多数社媒截图是白底黑字。在**夜间配色（暗室暖炭）**下，主站会自动把截图放进深灰相框内并轻柔降低眩光亮度（悬停或打开灯箱即恢复 100% 原图亮度），**不需要你手动 P 图做暗色版截图**。
4. **封面图建议**  
   - 比例：**16:9**（推荐分辨率 `960×540` 或 `1280×720`）。
   - 体积：建议单张封面控制在 `300 KB` 以内（优先 `.webp`、压缩 `.jpg` 或轻量 `.svg`），保证 GitHub Pages 首屏秒开。

---

## 4. HTML 小游戏开发与兼容规范

主站通过 `<iframe>` 在详情页左侧加载小游戏，并支持**重开**、**静音**、**独立窗口**和**全屏**。请遵循以下约定以获得最佳体验：

1. **响应式铺满容器**
   - `html, body` 设为 `width: 100%; height: 100%; margin: 0; overflow: hidden;`，避免在舞台内出现双滚动条。
   - Canvas / Three.js 渲染器必须监听 `window.resize`（或 `ResizeObserver`），保证在**正常舞台**和**全屏模式**之间切换时画面不变形、不模糊（建议按 `Math.min(devicePixelRatio, 2)` 适配高分屏）。
2. **按键滚动防穿透**
   - 如果游戏使用方向键或空格键，请在 `keydown` 里调用 `e.preventDefault()`，防止页面意外滚动。
3. **纯相对路径 & 零构建**
   - 游戏内引用的图片、音频、JS 模块一律使用相对路径（如 `./assets/bg.png`），**不要使用以 `/` 开头的根路径**，否则部署在 GitHub Pages 子路径（`/EveryDayGame/`）时会 404。
   - 建议尽量减少外链依赖；若使用 Three.js 等库，可将最小构建文件放进当前游戏的 `./lib/` 目录，或使用稳定的 ESM CDN。
4. **离线/零后端**
   - 网站为纯匿名静态站，游戏进度与最高分请使用 `localStorage` 本地保存，键名建议带上游戏 slug 前缀（如 `edg_003_best`）避免互相覆盖。

---

## 5. 宿主 ↔ 游戏轻通信协议（全可选）

**哪怕一个单文件 HTML 游戏完全不写下面的监听代码，也能正常游玩、重开与全屏。**  
如果你希望小游戏能实时响应主站的「静音按钮」与「明亮 / 夜间配色切换」，只需在游戏内加入约 15 行代码：

```js
// 1. 读取初始 URL 参数（开屏即生效，无闪烁）
const params = new URLSearchParams(location.search);
const host = {
  theme: params.get("theme") === "dark" ? "dark" : "light",
  muted: params.get("muted") === "1",
};

// 2. 监听主站动态切换消息
window.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "EDG_INIT") {
    if (msg.theme) host.theme = msg.theme;
    if (typeof msg.muted === "boolean") host.muted = msg.muted;
  } else if (msg.type === "EDG_THEME") {
    host.theme = msg.theme === "dark" ? "dark" : "light";
    // 在此更新游戏配色...
  } else if (msg.type === "EDG_MUTE") {
    host.muted = Boolean(msg.muted);
    // 在此静音/恢复你的 WebAudio 或 BGM...
  }
});
```

> 说明：对于原生 `<audio>` / `<video>` 标签，主站点击静音时也会尝试自动同步设置 `.muted` 属性；使用 WebAudio API 合成音效的游戏通过监听 `EDG_MUTE` 即可完美静音。

---

## 6. 新增一款游戏的标准流程

```bash
# 1. 一键生成标准目录与下一个期号
npm run new-game -- 003-your-slug --title "游戏名" --platform "贴吧"

# 2. 放入内容：
#    - 编写 games/003-your-slug/index.html
#    - 替换 games/003-your-slug/cover.png (或 cover.webp / cover.svg)
#    - 把原帖截图直接放进 games/003-your-slug/inspiration/
#    - 完善 games/003-your-slug/meta.json

# 3. 校验所有资源并刷新全局索引 games/registry.json
npm run sync

# 4. 本地启动预览并实测（明暗主题 + 试玩 + 重开 + 静音 + 全屏 + 截图灯箱）
npm run dev

# 5. 提交并推送到 main 分支，GitHub Pages 自动更新上线
git add .
git commit -m "Add game #03: 游戏名"
git push
```

---

## 7. 给 AI 的开箱即用提示词模板

下次有新点子，可以把下面这段直接发给 AI：

```text
请先阅读仓库里的 docs/GAME_SPEC.md 和 games/_template/。
我要制作第 N 款小游戏，目录名为 games/00N-xxx/。
灵感点子是：【在这里粘贴你的点子描述或灵感截图】。

请按规范完成：
1. 在 games/00N-xxx/index.html 实现完整可玩、有完成度、带清晰胜负反馈与音效的小游戏（响应 EDG_THEME 和 EDG_MUTE，自适应舞台与全屏）。
2. 生成一张 16:9 的封面 cover.svg（或 cover.png）。
3. 填写 games/00N-xxx/meta.json（含玩法说明、按键提示、灵感元数据）。
4. 运行 npm run sync 验证并更新 games/registry.json。
```
