# 公共模式 · 网页图片模糊遮罩

> 管理界面「Emby 网关 → 公共模式」打开「公共模式」+「图片模糊遮罩」后，网页端里的
> 封面、剧照、背景图原地变模糊并压暗，文字与按钮保持清晰。
> **只改 CSS 显示**：原图不重编码、不进缓存、不占 NAS 的 CPU，关掉开关 4 秒内恢复。

## 条目信息

| 项 | 值 |
|---|---|
| 线上条目名 | `公共模式模糊遮罩`（「个性化管理」里按名字匹配） |
| 产物文件 | `dist/public-mode-mask.js` · 103 行 / 3.3 KB |
| 源码 | `src/public-mode-mask/main.js`（122 行，单文件，手写） |
| 构建 | `node build.mjs public-mode-mask` |
| 部署 | `python3 tools/deploy.py --only public-mode-mask --apply` |
| 生效条件 | `PUBLIC_MODE=1` 且 `PUBLIC_IMAGE_MASK=1`；任意网页端/客户端 WebView 登录后自动执行 |

## 单元表

| 单元 | 职责 |
|---|---|
| `ensureStyle` | 往 `<head>` 插一段带 id 的 `<style>`（重复调用不会插两份） |
| `setVisible` | 切 `body.stashtool-public-mask`，所有样式挂在 body 类下，动态生成的卡片自动继承 |
| `clientApi` | 优先 `window.ApiClient`（网页端）；退 `AvdbMagicToolsClient.getRuntime().apiClient`（AVDB 客户端环境） |
| `refresh` | `getJSON(getUrl("PublicMode/Configuration"))` → `Enabled && ImageMask` → `setVisible`；失败保持现状 |

入口：先 `ensureStyle()` + `refresh()`，再 `setInterval(refresh, 4000)`，并监听
`visibilitychange`（切回标签页立刻对齐状态）。重复执行由 `window.__stashPublicModeMask` 兜住。

## 遮蔽范围

```css
body.stashtool-public-mask .cardImage
body.stashtool-public-mask .cardImageContainer > img
body.stashtool-public-mask .detailImageContainer img
body.stashtool-public-mask .itemBackdrop img
body.stashtool-public-mask .backdropImage
body.stashtool-public-mask img[src*="/Images/"]
body.stashtool-public-mask img[src*="/ActorStill"]
body.stashtool-public-mask [style*="/Images/"]
body.stashtool-public-mask [style*="/ActorStill"]
filter: blur(14px) brightness(.68) !important;
```

后两条覆盖 `background-image` 形态的卡片图（Emby 4.10 的场景卡就是背景图）。
封面上再 `scale(1.06)` 并给容器加 `overflow:hidden`，避免模糊边缘露出白边。
演员写真（`ActorStill`）也一并盖住——那是公共模式里最不该露的图。

## 不遮媒体库磁贴

首页「我的媒体」那一排库磁贴盖的是**库封面**（本仓库 `library_cards.py` 合成的卡片图，带库名），
不是影片内容，遮了只会让人找不到库。反面覆盖（特异性更高 + 同为 `!important`，放在最后一段）：

```css
body.stashtool-public-mask .card[data-id^="stash-"] .cardImage   /* 同样展开 clib- / tag- */
body.stashtool-public-mask .card[data-id^="stash-"] .cardImageContainer > img
body.stashtool-public-mask .card[data-id^="stash-"] img[src*="/Images/"]
body.stashtool-public-mask .card[data-id^="stash-"] [style*="/Images/"]
filter: none !important; transform: none !important;
```

判据是 **`data-id` 前缀**（`stash-` / `clib-` / `tag-`，见本仓库 id 体系），
**不能退回「只要卡上有 data-id 就放行」**：影片详情页顶部主视图那张卡
（`.card.detailImageContainerCard`）也带 `data-id="scene-<id>"`，按有无 `data-id` 放行会把
详情页主视图整块漏掉（实测就是这样漏的）。所以前缀列表里不能出现场景/演员/工作室/合集 id。
代价：将来新增一种库 id 前缀（如 `plib-`）要同步加进 `LIBRARY_IDS`，加漏只会多遮一点，不会漏遮。

侧栏的库条目是图标字体，没有图，不用管。库详情页本身不带大背景图，也没有需要放行的区域。
2026-12 全站扫法：首页 / 库页 / 详情页 / 演员页各一遍，列出「宽高 > 60px 且 `getComputedStyle().filter === 'none'`」
的 `img` 与 `[style*=background-image]`，除首页那 8 张库磁贴外应为 0 条。

## 为什么不做服务端模糊

服务端重编码（高斯模糊 + 压暗）能彻底防止客户端拿到原图，但每次刷新都要为每张图跑
Pillow，28k 库在 NAS 上会把 CPU 打满，且图片缓存里会混进两套字节。
公共模式的定位是「临时对外展示」，遮住观感足够；真要连客户端都不给原图，
应直接藏库（`PUBLIC_HIDE_LIBRARIES`）而不是模糊。

## 坑

1. **不要往 CSS 里写 `:root`**：本环境该词会被写盘脱敏替成占位符，整层变量失效
   （`stashtool-dev-ops` 技能里有记录）；这段样式只挂在 `body.stashtool-public-mask` 下，不碰变量。
2. **`ApiClient` 可能在脚本执行时还没就绪**：`refresh` 拿不到 api 就静默返回，等下一轮（4s）再试，
   不要在入口处抛错或抛异常，否则整条注入链会中断。
3. **状态由服务端决定，脚本不存本地开关**：`localStorage` 里的旧值会让「关掉遮罩」失效，
   调试时只认 `window.__stashPublicModeMask.refresh()` 的返回值。
4. `gen-docs.mjs` 只处理「外层 IIFE 的迁移条目」，这条是手写 ESM/单文件，本文手写维护。
5. **改完脚本，老浏览器不会自己换新的**：客户端把注入内容缓存在
   `localStorage['customjsServerConfig_<serverId>']`，登录/自动登录时不一定会重新拉
   `/CustomCssJS/Scripts`。验证前先 `localStorage.removeItem('customjsServerConfig_<serverId>')`
   再刷新（或换无痕窗口）；看到样式条数还是旧的，就是缓存没清。
