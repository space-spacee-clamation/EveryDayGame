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
  "save": {
    "enabled": true,
    "summary": "自动保存功德进度与已解锁法宝",
    "slots": {
      "default": "主存档"
    }
  },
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
| `save` | 否 | `{ enabled?, summary?, slots? }` | 声明本游戏支持的存档摘要及槽位中文名映射（如 `{ "pools": "塔罗牌池" }`），供主站存档管家展示 |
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
3. **纯相对路径 & 零构建（自动支持一键离线下载）**
   - 游戏内引用的图片、音频、JS 模块一律使用相对路径（如 `./assets/bg.png`），**不要使用以 `/` 开头的根路径**，否则部署在 GitHub Pages 子路径（`/EveryDayGame/`）时会 404。
   - 运行 `npm run sync` 时，脚本会自动扫描 `games/<slug>/` 内的所有文件与引用的主站共享依赖（如 `../../assets/js/edg-sdk.js`、`../../../../assets/vendor/three.module.min.js`）写入 `games/registry.json`；网站「本地下载」功能据此纯前端实时打包出双击可用的离线单文件 HTML、小白使用说明与自包含源码包。
   - 建议尽量减少外链依赖；若使用 Three.js 等库，可直接复用主站内置的 `assets/vendor/three.module.min.js`，或将最小构建文件放进当前游戏的 `./lib/` 目录。
4. **离线/零后端 & 统一本地存档**
   - 网站为纯匿名静态站（零后端、无云端上传）。**新游戏禁止直接裸写 `localStorage`**，所有进度、最高分、自定义配置、局内断点请统一通过 `window.EDG.save` 存取（见第 5 节），即可自动获得主站统一备份、`.edg-save.json` 文件与存档码导出导入、以及离线打包携带存档能力。

---

## 5. 宿主通信协议、欢乐豆内购与统一存档接口（EDG SDK v3）

**哪怕一个单文件 HTML 游戏完全不接入下面的代码，也能正常游玩、重开与全屏。**  
如果希望小游戏响应主站的**明暗主题 / 静音**、接入全站通用的**「欢乐豆」本地虚拟货币**，或接入**统一本地存档（`EDG.save`，支持主站集中备份、导出 `.edg-save.json` / 存档码及离线单文件无缝互通）**，只需在 `games/<slug>/index.html` 中引入一行相对路径脚本：

```html
<script src="../../assets/js/edg-sdk.js"></script>
```

> **为什么推荐直接引入 `edg-sdk.js`？**
> - **舞台内 & 独立窗口 / 离线单文件无缝兼容**：在主站 `<iframe>` 舞台内走宿主 `postMessage` 并呼出主站统一毛玻璃结账 / 存档管家弹窗；用户点「独立窗口」或双击下载后的离线单文件 HTML 时，SDK 自动回退到本地 `localStorage`（受限时优雅降级为内存存储）并内置轻量结账/领豆与离线存档管理弹窗（快捷键 `Alt + Shift + S`），业务代码一行不用改。
> - **跨游戏 & 跨标签页实时同步**：欢乐豆余额全站共享，永久内购解锁与本地存档（`edg_save_v1:<slug>`）按 `slug` 自动隔离，互不覆盖。

### 5.1 快捷接入示例（推荐）

```html
<script src="../../assets/js/edg-sdk.js"></script>
<script>
  const { beans } = window.EDG;

  // 1. 监听明暗主题、静音与欢乐豆余额变化
  EDG.onThemeChange((theme) => { /* "dark" | "light" */ });
  EDG.onMuteChange((muted) => { /* true | false */ });
  beans.onChange(({ balance, delta, reason, entitlements }) => {
    console.log("最新欢乐豆:", balance, "变动:", delta, reason);
  });

  // 2. 通关 / 成就发放欢乐豆（传 onceId 可防止同一成就重复刷豆）
  await beans.earn(100, "首次通关奖励", { onceId: "first_clear" });

  // 3. 统一游戏内购弹窗（推荐：支持永久解锁 & 消耗品，余额不足自动提供一键 ¥0 补豆）
  const buySkin = await beans.purchase({
    itemId: "skin_gold",
    name: "鎏金皮肤",
    price: 500,
    description: "永久解锁专属外观，仅需购买一次。",
    consumable: false, // false = 永久解锁（再次购买不重复扣费）
    confirm: true,     // true = 呼出主站统一毛玻璃内购确认弹窗
  });
  if (buySkin.ok) {
    // 发放商品（可通过 beans.hasItem("skin_gold") 在开局恢复已购状态）
  }

  // 4. 高频快捷扣豆（无弹窗，适合复活续命、抽卡十连、升级按钮）
  const revive = await beans.spend(50, "原地复活", {
    itemId: "revive",
    openTopupOnShortage: true, // 余额不足时自动弹出免费领欢乐豆窗口
  });
  if (revive.ok) {
    // 执行复活...
  }

  // 5. 在游戏内放一个「+ 免费领欢乐豆」按钮
  beans.openFreeShop();
</script>
```

### 5.2 `window.EDG.beans` 接口速查表

| 方法 / 属性 | 返回值 | 说明 |
| --- | --- | --- |
| `EDG.theme` / `EDG.muted` / `EDG.slug` | `string \| boolean` | 当前主题（`"dark" \| "light"`）、静音状态与游戏 `slug` |
| `EDG.onThemeChange(fn)` / `EDG.onMuteChange(fn)` | `() => void` | 监听主站主题或静音切换，返回取消订阅函数 |
| `EDG.beans.getBalance()` | `number` | 同步获取当前本地欢乐豆余额（新访客初始 1,000 豆） |
| `EDG.beans.onChange(fn)` | `() => void` | 监听余额与已购道具变化，回调 `{ balance, delta, reason, entitlements }` |
| `EDG.beans.earn(amount, reason, opts?)` | `Promise<Result>` | 发放欢乐豆奖励；`opts.onceId` 可保证一次性成就只领一次；`opts.silent` 可隐藏主站 Toast |
| `EDG.beans.purchase(item)` | `Promise<Result>` | **标准游戏内购接口**：参数 `{ itemId, name, price, description?, consumable = true, confirm = true }`；余额不足时弹窗内置「一键免费补豆并购买」 |
| `EDG.beans.spend(amount, reason, opts?)` | `Promise<Result>` | 无弹窗即时扣豆；支持 `opts.itemId`、`opts.consumable`、`opts.openTopupOnShortage` |
| `EDG.beans.hasItem(itemId)` | `boolean` | 查询当前游戏是否已购买过某道具（开局恢复永久解锁项用） |
| `EDG.beans.getItemCount(itemId)` | `number` | 查询当前游戏某道具累计购买次数 |
| `EDG.beans.getEntitlements()` | `Record<string, Item>` | 获取当前游戏下所有已购道具字典 |
| `EDG.beans.openFreeShop(opts?)` | `Promise<Result>` | 呼出主站「欢乐豆补给中心（点击就送）」弹窗 |
| `EDG.beans.claimFree(amount, reason?)` | `Promise<Result>` | 在游戏内直接点击免费领取指定数量欢乐豆 |

**统一返回对象 `Result` 字段**：
- 成功：`{ ok: true, balance, amount?, charged?, alreadyOwned?, itemId?, entitlements }`
- 失败/取消：`{ ok: false, code, balance, shortage?, itemId?, entitlements }`
  - 常见 `code`：`"CANCELLED"`（玩家取消内购）、`"INSUFFICIENT_BALANCE"`（余额不足）、`"ALREADY_CLAIMED"`（`onceId` 已领过）、`"INVALID_AMOUNT"`。

### 5.3 统一本地存档接口（`window.EDG.save`）

`EDG.save` 为每款游戏提供独立隔离的槽位化本地存档（底层按 `edg_save_v1:<slug>` 存储，单游戏上限 `512 KB`，最多 `16` 个槽位），并自动支持：
- **单游戏导出/导入**：`.edg-save.json` 文件与可复制粘贴的压缩存档码（`EDGZ1:` / `EDGS1:`）；
- **全站总档案备份**：`.edg-archive.json`（含欢乐豆钱包、永久解锁、偏好设置与全部作品存档）；
- **离线打包带存档**：在主站下载离线单文件/ZIP 时可选附带当前本地存档作为初始种子（首次打开自动写入，后续不覆盖新进度）。

#### 快捷接入示例

```js
const { save } = window.EDG;

// 1. 若有旧版裸 localStorage 键，开局执行一次性平滑迁移（仅目标槽位为空时触发）
await save.migrateLegacyKey("old_game_key_v1", "profile", {
  schemaVersion: 1,
  label: "玩家档案",
});

// 2. 同步读取槽位（内置深拷贝、版本迁移与损坏兜底，无需手写 try/catch）
const profile = save.get("profile", {
  schemaVersion: 2,
  fallback: () => ({ bestScore: 0, settings: { speed: 1 } }),
  validate: (d) => typeof d?.bestScore === "number",
  migrate: (oldData, oldVer) => (oldVer === 1 ? { ...oldData, settings: { speed: 1 } } : oldData),
});

// 3. 写入槽位（简写 save.set(data, opts) 默认写入 "default" 槽位）
await save.set("profile", { bestScore: 1280, settings: { speed: 2 } }, {
  schemaVersion: 2,
  label: "玩家档案",
  summary: "最高分 1280",
});

// 4. 响应外部导入 / 清空 / 跨标签页同步
save.onChange(({ reason }) => {
  if (reason === "import" || reason === "clear" || reason === "sync" || reason === "seed_reset") {
    reloadStateFromSave();
  }
});

// 5. 在游戏菜单放一个「存档管理」按钮（主站呼出统一弹窗，离线版呼出内置弹窗）
save.openManager();
```

#### `window.EDG.save` 接口速查表

| 方法 | 返回值 | 说明 |
| --- | --- | --- |
| `EDG.save.ready()` | `Promise<SaveSnapshot>` | 等待宿主 `EDG_INIT` 同步完成（离线/独立模式立即完成，内置 300ms 超时兜底） |
| `EDG.save.getStatus()` | `{ mode, persistent, isOfflineBuild, hasSeed, bytes, limitBytes }` | 查询当前存储模式（`"host" \| "local" \| "memory"`）、是否可自动持久落盘与已用字节数 |
| `EDG.save.has(slot?)` | `boolean` | 同步判断指定槽位（默认 `"default"`）是否存在 |
| `EDG.save.get(slot?, opts?)` | `any` | 同步读取深拷贝数据；`opts` 支持 `{ schemaVersion, fallback, validate, migrate }` |
| `EDG.save.getMeta(slot?)` | `SlotMeta \| null` | 获取 `{ slot, schemaVersion, label, summary, updatedAt, bytes }` |
| `EDG.save.list()` | `SlotMeta[]` | 列出当前游戏全部槽位元信息（按 `updatedAt` 倒序） |
| `EDG.save.set(slotOrData, data?, opts?)` | `Promise<SaveResult>` | 写入槽位；`opts` 支持 `{ schemaVersion, label, summary }` |
| `EDG.save.patch(slotOrPartial, partial?, opts?)` | `Promise<SaveResult>` | 对纯对象槽位执行浅合并更新 |
| `EDG.save.remove(slot?)` | `Promise<SaveResult>` | 删除指定槽位（如单局结算后清理 `"run"`） |
| `EDG.save.clear()` | `Promise<SaveResult>` | 清空当前游戏全部槽位 |
| `EDG.save.onChange(fn)` | `() => void` | 监听存档变化，回调 `{ reason, slot, slots, record }` |
| `EDG.save.migrateLegacyKey(key, slot?, opts?)` | `Promise<SaveResult>` | 一次性平滑迁移旧版裸 `localStorage` 键 |
| `EDG.save.exportData()` / `encodeCode()` | `Object` / `Promise<Result>` | 生成标准 `.edg-save.json` 对象或压缩存档码（`EDGZ1:` / `EDGS1:`） |
| `EDG.save.importData(payload, opts?)` | `Promise<SaveResult>` | 校验并导入单游戏存档对象、JSON 字符串或存档码 |
| `EDG.save.openManager(opts?)` | `Promise<SaveResult>` | 呼出统一存档管理弹窗（离线版亦可按 `Alt + Shift + S` 或点右下角极简图标呼出） |
| `EDG.save.configure({ floatingButton })` | `void` | 可关闭离线版默认右下角极简存档图标（若游戏已自带显眼入口） |

#### 存档接入约定（必读）

1. **禁止新增裸写 `localStorage`**：除旧版迁移外，所有持久化数据一律走 `window.EDG.save`。
2. **标准槽位命名建议**：
   - `default`：轻量游戏通用单槽位（最高分、基础解锁）；
   - `profile`：跨局持久数据（偏好、图鉴、累计战绩、自定义牌池/配置）；
   - `run`：单局中途断点（开新局或结算后调 `remove("run")` 清除）；
   - `slot1` / `slot2` / `slot3`：多档位策略/RPG 游戏。
3. **提供可读元信息**：写入时尽量传入 `label`（≤24 字）和 `summary`（≤80 字），便于玩家在存档管家里识别进度。
4. **体积与写入节流纪律**：只存纯 JSON 最小状态，不存 Base64 贴图/音频或临时渲染对象；不在 `requestAnimationFrame` 中高频写盘，仅在关键节点（回合结束、保存编辑、结算、暂停）写入；单游戏建议 `< 100 KB`，硬上限 `512 KB`。
5. **与欢乐豆职责分离**：虚拟货币与内购永久解锁统一走 `EDG.beans`，游戏进度走 `EDG.save`；全站导出会自动同时打包两者。

### 5.4 底层 `postMessage` 协议（不引入 SDK 时也可直连）

| 方向 | `type` | 关键字段 | 说明 |
| --- | --- | --- | --- |
| 宿主 → 游戏 | `EDG_INIT` | `theme, muted, slug, currency, save: { persistent, limitBytes, record }` | iframe 加载完成初始化同步 |
| 宿主 → 游戏 | `EDG_THEME` / `EDG_MUTE` | `theme` / `muted` | 动态切换主题或静音 |
| 宿主 → 游戏 | `EDG_WALLET_UPDATE` | `balance, delta, reason, entitlements` | 任意余额或道具变化时广播给当前游戏 |
| 宿主 → 游戏 | `EDG_SAVE_UPDATE` | `record, reason, slot?, persistent?` | 宿主或跨标签页变更/导入/清空存档时广播 |
| 游戏 → 宿主 | `EDG_WALLET_QUERY` | `requestId` | 查询余额与已购道具 |
| 游戏 → 宿主 | `EDG_WALLET_EARN` | `requestId, amount, reason, onceId?, silent?` | 游戏发豆奖励 |
| 游戏 → 宿主 | `EDG_WALLET_SPEND` | `requestId, amount, reason, itemId?, consumable?, openTopupOnShortage?` | 游戏无弹窗直接扣豆 |
| 游戏 → 宿主 | `EDG_IAP_PURCHASE` | `requestId, itemId, itemName, price, description?, consumable?, confirm?` | 发起统一游戏内购结账流程 |
| 游戏 → 宿主 | `EDG_WALLET_CLAIM_FREE` | `requestId, amount, reason?` | 直接免费领豆 |
| 游戏 → 宿主 | `EDG_WALLET_OPEN_SHOP` | `reason?, shortage?` | 打开主站欢乐豆免费补给弹窗 |
| 宿主 → 游戏 | `EDG_IAP_RESULT` | `requestId, ok, code?, balance, ...` | 对应 `requestId` 的内购异步响应 |
| 游戏 → 宿主 | `EDG_SAVE_QUERY` | `requestId` | 拉取当前游戏最新存档信封 |
| 游戏 → 宿主 | `EDG_SAVE_SET` | `requestId, slot, data, schemaVersion?, label?, summary?` | 写入或覆盖指定槽位 |
| 游戏 → 宿主 | `EDG_SAVE_REMOVE` | `requestId, slot` | 删除指定槽位 |
| 游戏 → 宿主 | `EDG_SAVE_CLEAR` | `requestId` | 清空当前游戏全部槽位 |
| 游戏 → 宿主 | `EDG_SAVE_OPEN_MANAGER` | `requestId?, tab?` | 打开主站统一存档管理弹窗 |
| 宿主 → 游戏 | `EDG_SAVE_RESULT` | `requestId, ok, code?, record?, bytes?, updatedAt?` | 对应 `requestId` 的存档异步响应 |

> 说明：对于原生 `<audio>` / `<video>` 标签，主站点击静音时也会尝试自动同步设置 `.muted` 属性；使用 WebAudio API 合成音效的游戏通过监听 `EDG.onMuteChange` 或 `EDG_MUTE` 即可完美静音。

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
1. 在 games/00N-xxx/index.html 实现完整可玩、有完成度、带清晰胜负反馈与音效的小游戏（引入 ../../assets/js/edg-sdk.js，响应主题与静音，自适应舞台与全屏；所有进度/最高分/预设统一走 window.EDG.save 存取，不直接裸写 localStorage；如适合奖励/道具/皮肤/复活/抽卡玩法，可接入 window.EDG.beans 的 earn / purchase / spend / openFreeShop 欢乐豆内购接口）。
2. 生成一张 16:9 的封面 cover.svg（或 cover.png）。
3. 填写 games/00N-xxx/meta.json（含玩法说明、按键提示、灵感元数据）。
4. 运行 npm run sync 验证并更新 games/registry.json。
```
