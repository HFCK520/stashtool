# SJP · 播放页「预览」时间轴

> 由 `node tools/gen-docs.mjs` 从 `entries/preview-timeline.json` 生成，别手改本文件；
> 要补说明就改 `entries/preview-timeline.json` 的 summary，或写 `docs/_notes/preview-timeline.md`。

## 条目信息

| 项 | 值 |
|---|---|
| 线上条目名 | `SJP 预览时间轴`（「个性化管理」里按名字匹配） |
| 产物文件 | `dist/sjp-preview-timeline.js` · 2887 行 / 84.6 KB |
| 源文件 | `assets/preview-timeline/sjp-preview-timeline.js`（2043 行） |
| 模块 | 15 个文件 / 源码共 1576 行 |
| 加载顺序 | 「个性化管理」按数组顺序拼成一份 `/web/custom-cssjs.js`，本条目依赖的全局见下 |
| 构建 | `node tools/split.mjs preview-timeline && node build.mjs preview-timeline` |

## 模块表

| 文件 | 标题 | 行数 | 导出 | 职责 |
|---|---|---|---|---|
| `10-constants.js` | 常量与状态 | 96 | 23 | doc 引用、样式/类名/标签序号、浏览按住时长、滚轮增益、惯性收敛参数（SETTLE_*）、格子尺寸（GAP/MIN/MAX_ITEM_H/TEXT_H）、重同步上限、state 全量字段、日志。 |
| `20-styles.js` | 样式与元素 | 89 | 2 | addStyles（整段 <style>：面板、格子、刻度、高亮、移动端）+ el 建元素。 |
| `30-format.js` | 时间格式化 | 10 | 2 | pad2 / fmtTime（h:mm:ss）。 |
| `40-playback.js` | 播放器接入 | 122 | 9 | ApiClient、PlaybackManager（带 key 的封装）、当前影片 id、播放位置与 seek、总时长、可用 video 元素、暂停判定。 |
| `50-osd.js` | OSD 元素定位 | 59 | 2 | findOsd（Emby 播放器 OSD 容器）+ resetOsdState。 |
| `55-tabbar.js` | 「预览」标签与面板开关 | 222 | 8 | makeButton / showTabBar / attachTo（把按钮挂进 OSD 标签栏）/ onBeforeTabChange / openTab / closeTab，以及 OSD 自己收起时的收尾（bindOsdHide/onOsdHideEvent → closeTab）、共享选中条（.emby-tabs-selected-background）的锚点交接与老内核兜底定位。 |
| `58-expand.js` | 预览带拉成整屏网格 | 342 | 18 | 把手（向上拖，点一下不动）、挂载与状态同步（mountGrip/syncGrip）、条带→网格的位置过渡（visibleCells/flipCells/slideCell/slideThumb/morphToGrid）、enterGrid/leaveGrid（同一批格子就地排成网格）、bleedFull（整屏时左右铺满视口：flex-basis + 负外边距，收回时摘干净）、layoutExpanded（列数与格子几何）、scrollToIndex（跨格才整体滚一行）、morphToStrip/flipBackToStrip（收回动画：展开的逆向）、placeRow/layoutBand/BAND_ROWS（长片懒排：只给视口附近几行写定位）、visibleIndexRange（可见区间按几何算，不逐格量 rect）、onGridUserGesture/onGridScroll（用户翻墙时停跟播）、expand/collapse（收起带淡出）、整屏内容区下拉收起（onPullStart/onPullMove/onPullEnd）、syncExpanded。 |
| `60-data.js` | 取缩略图并建面板 | 138 | 3 | parsePlaylist（Playlist 接口里的缩略图轨道）、load、build（面板骨架 + 格子 DOM + 事件绑定）。 |
| `65-geometry.js` | 几何：格子高度、位移与中心点 | 116 | 8 | bindVideo、layout（按视口高度算每格高度与总宽）、indexAtSeconds（时刻→第几格）、translateFor / applyTranslate / secondsForTranslate / centerIndex / secondsAtX（统一按格子索引轴换算）。 |
| `70-browse.js` | 浏览态与惯性收敛 | 99 | 7 | enterBrowse / exitBrowse（按住进入浏览、松手退出）、gainForSpeed、startSettle（惯性滑动收敛到目标位移）、seekSeconds、updateHighlight（按格子索引轴高亮）。 |
| `75-loop.js` | 跟随播放的主循环 | 114 | 4 | onFrame（播放中跟随滚动、重同步）、timeSource（播放位置来源选择）、startLoop / stopLoop。 |
| `80-pointer.js` | 指针与滚轮交互 | 101 | 5 | stopTouchBubble、onPointerDown / onPointerMove / onPointerUp（拖动 + 惯性 + 松手 seek）、onWheel。 |
| `90-tick.js` | 轮询与启动 | 68 | 2 | tick（等播放器就绪、挂按钮、按影片变化重建）、start。 |
| `main.js` | 入口（import 各模块 + 原文件尾部语句） | 111 | – | 构建入口，等价于原文件的收尾部分 |
| `env.js` | 运行环境 | 4 | 1 | 原外层 IIFE 的 window 形参，改成模块级常量 |

# 预览时间轴 · 补充说明（手写，gen-docs 不会覆盖）

## Emby 原版标签切换动画（照抄的参数）

`videoosd.js` 里 beforetabchange 处理器，`enableTabAnimation` 为真（低端设备会关）且
`newPanel.animate` 存在时：

```js
newPanel.animate([
  { opacity: '0', transform: 'translate3d(±1.5%, 0, 0)', offset: 0 },
  { opacity: '1', transform: 'none', offset: 1 }
], { duration: 350, iterations: 1, easing: 'cubic-bezier(0.1, 0.9, 0.2, 1)' });
```

- 方向：`index < previousIndex` 从左侧（`-1.5%`）进，否则从右侧（`1.5%`）进。
- `5 !== index && 5 !== previousIndex`：最后一个标签不参与这段动画。
- 面板本身是 `display:none` 瞬切（`.videoosd-tab:not(.videoosd-activetab){display:none}`）；
  容器只有 `transition:height .4s ease-out` + `-hidden{height:0}`，
  所以「衔接感」全靠上面这段 350ms 的 WAAPI。

## 本脚本的补丁

1. `openTab()` 给预览面板做同一套入场，但**只在从别的标签切过来时**做（原版的
   `previousIndex` 为空 = 从全收起状态打开时不做面板动画，只让容器高度展开）；
   方向按原版规则：预览索引 6 永远大于原生标签，从右侧进；设备按原版
   `enableTabAnimation` 的同一套判据决定要不要动画。
2. `onBeforeTabChange()` 里 `animateTargetPanel()`：原版处理器只认它构造时抓死的
   `tabContainers`，从预览（索引 6）切回原生标签时那段动画可能整段跳过。这里在
   `requestAnimationFrame` 里查目标面板有没有 `playState === 'running'` 的动画，
   没有才补（从左侧进，因为 6 → 0..4 属于「往前翻」），避免和原版重复叠两遍。
3. `closeTab()` / `onBeforeTabChange(index = -1)` 照抄原版收起顺序：
   先给容器加 `videoosd-tabcontainers-hidden`（`height` `.4s ease-out` 收到 0，
   面板保持 `videoosd-activetab` 一起被裁掉），`transitionend`（老内核不派发时
   用 460ms 兜底定时器）后再 `hide` 容器、摘面板、去掉 `videoosd-bottom-with-opentab`。
   不要立刻摘 `activetab` / 立刻去 `with-opentab`，否则面板「啪」一下消失、
   只剩空容器在收高度，和原版手感不一样。
4. 收起途中再点预览：`cancelClose()` 作废收尾、容器直接重新展开；点原生标签时
   立刻摘掉预览面板的 `activetab`（原版此时会给新面板加 activetab，两边同时
   `display` 会并排挤在半宽里）。

## 点击某一格：滚动过去，不瞬移

`seekSeconds()` 不再直接 `applyTranslate`，而是建一个带固定终点的 settle：

```js
state.settle = { from, to, start, dur: settleMsFor(px) };
```

- 时长 240~780ms，按像素距离插值（`SETTLE_*` 常量），smoothstep 缓动，和浏览归位同一手感。
- 视频立刻 seek（点下去就有反应），条带随后滚过去。
- `state.seekHold = { to, at }`（`SEEK_HOLD_MS` = 2000ms）：视频 `currentTime` 还没到位的
  窗口里，时间源上报的旧时刻会把条带拽回去；这段时间 `onFrame` 只认目标时刻，
  等 `|src.sec - to| <= RESYNC_LIMIT` 或超时才恢复跟随。
- 高亮在点击瞬间就落到目标格，不等滚动结束。

## 校验工具的基线坑

`assets/preview-timeline/sjp-preview-timeline.js` 现在同步的是**产物形态**
（最外层 `(() => {`，没有 IIFE 形参）。`tools/equivalence.mjs` 里原本无条件给
env.js 的 `export const` 免掉 1 个 var 声明符；基线换成产物形态后这条豁免会误报
（175 → 175 允许 +1）。现在只在「基线去掉注释后确实以 `(function (` 开头」时才豁免。

## 打开预览时条带「弹一下再回位」（已修）

现象：点「预览」后条带随面板上滑，约 0.4~0.7s 后整体跳一下（有时先缩一下再弹回）。

原因：`.videoosd-tabcontainers` 的高度是 `0 → var(--videoosd-tabs-height)` 的
`.4s ease-out` 过渡。`openTab()` 里 `layout()` 量到的 `view.clientHeight` 是动画
中间值（首次几乎为 0），于是按「假高度」算了格子高度和 `cell.style.top`；过渡
结束前后 `tick`（700ms 一轮）再量到真高度又排一次 —— 两次几何不同，看起来就是
弹一下。若 tick 恰好落在过渡中间，还会先按半截高度缩一次再弹回原位。

修法：**几何不再依赖面板高度**。

- 格子高度只按宽度算（`view.clientWidth / 5.2 / aspect`，夹在 `MIN_ITEM_H`~`MAX_ITEM_H`）；
- 垂直居中交给 CSS：`.sjpPtlCell{top:50%;transform:translateY(-50%)}`，`layout()`
  不再写 `cell.style.top`；
- `tick` 只在 `clientWidth` 变了（>8px）才重排，高度变化（展开/收起动画）不再触发。

这样容器高度怎么变都只是把条带居中裁出来，打开全程零重排。验收：Chromium 里
逐帧采样 `.sjpPtlCell` 的 `getBoundingClientRect().top`，从点击到 +3s 应单调连续
（随容器上滑），不出现某一帧 ±20px 的跳变；稳定后 `cell` 中心与 `.sjpPtlView`
中心差 0px。复刻方法：`videoosd.html` + `videoosd.css` + `flex` 工具类
（`.flex{display:flex}` 等，webclient 全局样式里的，别漏），否则面板不拉伸、
`view.clientHeight` 恒 0，量不到真实几何。

## 拉成整屏：点不动、渐变网格、能收回去（v2）

### 1. 点一下把手不再展开
以前 `onGripUp` 里 `if (!d.moved || passed) expand();`，**按下那一刻**还先
`enterGrid()`：手指刚碰上，条带就整块跳成网格，看起来就是「点一下直接换了个面板」。
现在按下只把高度冻住（`setHeight(stripH)` + `transition:none`），
位移不足 `TAP_SLOP`(6px) 一律 `abortDrag()`——把内联高度/过渡还回去、网格退回条带，
等于什么都没发生。

### 2. 拉起来时是「滑过去」而不是「换面板」
拉过整屏行程的 `MORPH_AT`(8%) 才 `morphToGrid()`：

1. `visibleCells()` 先记下当前**真的看得见**的格子（横向纵向都要判，只看纵向会把
   屏幕外的格子也算进来）的屏幕坐标；
2. `enterGrid(focusIndex())` 换布局，并把网格滚到「条带正中间那一格」所在的行；
3. 对这些格子做 FLIP：`cell.animate([{left,top,width 用旧值}, {…新值}])`，
   缩略图高度另用一条 `height` 动画跟上。

能这么写的前提是**两个状态的基准变换一致**：网格态的 `top` 写 `rowTop + cellH/2`，
`transform` 保持 CSS 的 `translateY(-50%)`（以前写 `transform:none` + `top:rowTop`，
基准不同，位置动画首尾都会跳）。格子高度取 `thumbH + TEXT_H`，和 CSS 居中口径差
不到 1px。只动 `left/top/width` 和缩略图 `height`，全部走 WAAPI，100 格里只动看得见
的那十来个。

后面那些格子本来就在裁剪区外，随容器长高一行行露出来（网格内容顶在面板上沿，
面板长高 = 墙往上长，下面的行不断出现）。

### 3. 收不回去的两个真原因
- **监听挂错了元素**：`pointermove/up` 原先 `addEventListener` 在把手上。客户端
  WebView 里 `setPointerCapture` 不保证生效，手指一离开 20px 的小条 `pointermove`
  就断供——拉得起来、收不回去。现在统一挂 `document`（捕获阶段）。
- **整屏高度把把手顶出屏幕**：`fullH = innerHeight - 标签栏`没算 `.videoOsdBottom`
  的 `padding-bottom` / `safe-area-inset-bottom`，面板上沿会跑到视口外，把手跟着没了。
  现在按几何算：`fullH = containers.getBoundingClientRect().bottom - 标签栏高度`
  （`.videoOsdBottom` 是 `fixed bottom:0`，面板底边位置固定），面板上沿正好落在
  标签栏下沿，标签栏在整屏态下仍然可点。

### 4. 收起手势：三个入口
- 把手向下拖（`drag.closing`，逻辑和上拉对称）；
- **内容区**已滚到顶时向下拉：`touchstart/touchmove` 挂在 view 上（`touchmove`
  非 passive，够 `PULL_SLOP` 才 `preventDefault` 接管）；`scrollTop>0` 时不接管，
  留给原生滚动；`overscroll-behavior:contain` 保证接管前页面不会先滚一下；
- Esc / 关标签（`resetExpand`）。

收起动画：高度 `.24s` 收到条带，同时网格内容淡出（`slider.opacity`），
落地后 `leaveGrid()` 再淡回条带 —— 不做格子反向 FLIP，省得为 `top:50%` 的基准
变换再算一遍。收起途中重新拉开要先 `clearTimeout(collapseTimer)` + `restoreSlider()`，
否则网格会停在 `opacity:0`。

### 5. 验收（Chromium，390×844 手机视口，真实 `videoosd.css`）
- 点把手：`containers.height` 不变、无 `.sjpPtlGrid`、内联 `height` 已摘；
- 上拉第 48px 触发变形：单格 `left/width` 与缩略图 `height` 逐帧连续
  （118→117→110→102→90→64→…→27；128→126→…→106；72→71→…→60），300ms 内落位；
- 松手：`height=viewport-标签栏`，把手 `top=46`（屏幕内），标签栏可见；
- 内容区下拉：`height` 随手指回落，松手后 `grid=false / expanded=false`；
- 触屏（`Input.dispatchTouchEvent`）与鼠标两条路径都过。


## 整屏预览：悬浮控件、手势抢触摸、收不回去（2026-12-06 修，真机反馈）

用户报「拉出面板时把局内暂停/快退/快进顶着往上走；再点小横条拖不回去，反而在调音量/亮度」。

### 1. 中部控件是被 `--osd-height` 顶上去的

`videoosd_nontv.css`：

```css
.videoOsdBottom-center-controls{position:fixed;bottom:max(calc(50% - 1.25em),var(--osd-height));…}
```

而 `videoosd.js` 用 `ResizeObserver` 把 `.videoOsdBottom` 的 `offsetHeight` 实时写进
`--osd-height`。面板一长高，这组按钮就贴着面板上沿一路往屏幕顶滑（整屏时正好停在
屏幕外一点，半个身位卡在最上沿）。它们本来也够不着，整屏浏览时更没用。

修法：拖动开始 / `expand()` 时给 `.videoOsdBottom` 挂 `.sjpPtlChromeOff`
（`display:none!important`，连 `.osdPosterContainer` 一起），`collapse()` 落地后摘掉。
不要等到展开动画结束再收：动画那 240ms 里它们还在往上滑，肉眼就是「顶着元素上去」。

### 2. 手势插件在 document 上，面板里「没人接」的地方会漏

`emby-client/patches/stashgesture-plugins.js` 在 `document` 冒泡阶段收
`touchstart/touchmove`：横滑 = seek，纵向偏大 = 左亮度/右音量；白名单只有
`.sliderContainer / input / button / a`。条带（`.sjpPtlView`）和把手各自 `stopPropagation`
能挡住自己那块，但**标签栏「预览」两边的空白、面板上沿那一条、OSD 的内边距**
谁都不管 —— 手指落偏十几像素就变成调音量/亮度，看起来像「抓把手抓出了音量」。

修法：面板在屏上（`state.open`）时，在 `.videoOsdBottom` 这一层（冒泡阶段）统一
`stopPropagation()` 所有 touch 事件。目标元素自己的处理器已经跑过，切标签 / 点格子 /
下拉收起都不受影响；把手命中区同时加宽到 `min(72%,360px)`（24px 高，整屏 30px），
不用再瞄那根 46×4 的小条。

### 3. 「拖不回去」是阈值方向写反了

旧代码只有一个 `CLOSE_RATIO=0.35`，且收起判定写成：

```js
if (h >= stripH + (fullH - stripH) * 0.35) expand(); else collapse();
```

`h` 是**剩余高度**，等于要把面板往下拖掉 65% 才收；中途松手一律弹回整屏。
现在分开：

- 开门：`h >= stripH + 行程 * OPEN_RATIO(0.35)`；
- 关门：`h <= fullH - max(36, 行程 * CLOSE_RATIO(0.15))` —— 竖屏约 70px、
  横屏取 36px 下限（横屏条带和整屏只差一百来像素，纯比例会一碰就收）；
- 另外认「快速一甩」：`|dy| ≥ 24px` 且 `|v| ≥ 0.6px/ms`、松手前 120ms 内还有 move，
  向下甩收、向上甩开。速度用 `v*0.7 + 上次*0.3` 平滑。

### 4. 这轮验收（Chromium + 真实 videoosd.css，390×844 与 844×390）

- 上拖全程 `.videoOsdBottom-center-controls` 的 computed `display` 都是 `none`，
  `--osd-height` 照样涨到视口高度；
- 整屏后 `elementFromPoint(把手中心)` = `.sjpPtlGrip`；标签栏空白处竖滑，document 上
  影子手势插件收到 0 条事件；
- 下拖 28px 松手 → 弹回整屏；下拖 140px（竖屏）/ 70px（横屏）→ 收回条带，
  `cc` 恢复 `flex`，`.videoOsdBottom` 上的 `sjpPtlChromeOff` 已摘；
- 条带横向浏览、网格内原生纵向滚动（`scrollTop 873`）、点格子 seek（12 格 → 120s）
  都不受影响，且全程 0 条手势泄漏。

## 真机复现：「完全展开后把手拖不动，一按就是音量/亮度」（2026-12-06 二次修）

### 根因：顶栏 `.skinHeader` 盖在把手上面

`modules/layout/layout.css`：

```css
.skinHeader{position:fixed;top:0;left:0;right:0;z-index:1;display:flex;…}
```

视频页的顶栏就是 `.skinHeader.videoOsdHeader`（返回箭头/标题/静音/全屏那一行），
`videoOsdHeader-hidden` 只把 `opacity` 降到 0，**元素还在、还吃触摸**。它在
`.videoOsdBottom` 外面（body 级兄弟），高度到 90+ px。

整屏后把手落在面板上沿（约 y=46~76），正好在顶栏覆盖区里：
`elementFromPoint(把手中心)` 返回的是 `.skinHeader`，`pointerdown` 根本到不了把手；
事件继续冒泡到 document，就进了 emby-client 的手势插件（纵向 = 音量/亮度）。
这就是「拖都拖不动、一按就是音量」。条带态把手在屏幕下方，离顶栏远，所以那时正常。

### 修法（两条，互为兜底）

1. `chromeOff()` 除了给 `.videoOsdBottom` 挂 `.sjpPtlChromeOff`，也挂到 `<html>`
   （顶栏是 OSD 的兄弟节点，只挂 OSD 选不到），CSS：

   ```css
   .sjpPtlChromeOff .skinHeader,.sjpPtlChromeOff .videoOsdHeader{pointer-events:none}
   .sjpPtlChromeOff .skinHeader>*,.sjpPtlChromeOff .videoOsdHeader>*{pointer-events:auto}
   ```

   顶栏空白不再截触摸，返回/静音/全屏这些按钮仍可点。

2. **顶带拖动**（`bindBand()`，document 捕获阶段）：面板开着时，盯住
   `面板上沿 -8 … +32px` 这条带子里的触摸，纵向拖过 8px 就接管成同一套拉高/收起 ——
   **按坐标判定，不看命中的是哪个元素**。这样即使客户端以后又叠一层覆盖物，
   把手照样能拖。命中顶栏时还会 `stopPropagation`，顺手掐掉手势插件和它的
   长按 2x 定时器。

### 诊断通道（__ptl_ 探针）

客户端是 `file://` 加载页面，**相对路径打不到服务器**（之前 probe 一直没在日志里出现就是
这个原因）。现在 `probeUrl()` 用 `ApiClient.serverAddress()` 拼绝对地址，两类探针：

- `__ptl_<BUILD>_open_…`：打开标签时打一发（`10-constants.js` 的 `BUILD` 一看就知道
  真机跑的是哪一版）；
- `__ptl_<BUILD>_hit_<inGrip>_<x>_<y>_<面板top>_<面板高>_<把手top>_<把手高>_<expanded>_<类名>`：
  整屏后**第一下触摸**打到哪个元素 —— 服务端日志
  `docker logs stash-jellyfin-proxy-zh | grep __ptl_` 直接读。

### 验收（Chromium，复刻了一层 `position:fixed;height:92px;opacity:0` 的 .skinHeader）

- 整屏后 `elementFromPoint(把手中心)` = `.sjpPtlGrip`，`.skinHeader` 的 computed
  `pointer-events` = `none`；收起后又回到 `auto`、`<html>` 上的类已摘；
- 人为把顶栏改回 `pointer-events:auto`（模拟又被盖住）：从把手位置下拖 140px
  仍能收起条带（走的是顶带通道）；
- 条带中部横拖浏览（translate 变化 439px）、网格里点格子 seek、收起后中部控件恢复，
  全程 0 报错。

### 真机确认（2026-12-06，OPPO OPD2404 / 1142×740 CSS 横屏）

重启客户端后服务端日志里的命中探针：

```
__ptl_d1206c_hit_1_564_73_58_740_58_30_1_sjpPtlGrip…
```

`inGrip=1`、命中元素是 `.sjpPtlGrip`（面板 top=58 / 高=740 / 把手 top=58 / 高=30），
即顶栏已经让开、把手收得到 pointerdown；后续点在墙上的是 `.sjpPtlThumb`。
用户复测：「没有问题」。

### 整屏铺满 + 收起后状态复原（2026-12-06 第二轮真机反馈）

真机（OPPO OPD2404 横屏）上拉到整屏后，面板左右各露一条视频：`.videoOsdBottom`
带左右内边距（`min(5ch,2vw)`，新版是 `max(min(5ch,2vw), --window-inset-*)`），
容器缩在里面。点那两条空白会把标签收起，之后点「预览」或别的标签面板就错乱。

1. **宽度不归 `width` 管**：容器是 `.videoOsdBottom-maincontrols`
   （`flex-direction:row;flex-wrap:wrap`）里的 flex item，CSS 自带 `flex-basis:100%`，
   主轴尺寸由 flex-basis 决定 —— 内联 `width` 被完全无视（实测写 1440px 后
   computed 仍是 1401.6px）。铺满 = `flex-basis: floor(原宽)+左内缩+右内缩` +
   左右负 margin；向下取整 1px，差一丁点会被 wrap 折到下一行。
2. **量不到就别动**：`getBoundingClientRect().width === 0`（jsdom、面板还没显示）
   时直接返回，否则「右内缩 = 视口宽 - 0」会把整块面板推到屏幕外。
3. **收起要连状态一起还原**：`onBeforeTabChange`（点原生标签、以及点面板外
   收起标签的 `selectedTabIndex = -1`）里补 `resetExpand()`；再在 document 上
   监听 `video-osd-hide`（Emby 在 OSD 完全隐藏后派发，bubbles）→ `closeTab(true)`。
   只摘 `videoosd-activetab` 而留着内联高度 / `.sjpPtlGrid` / 铺满外边距，
   就是「再点预览就出 bug」。`openTab()` 开头也先 `resetExpand()` 兜底。
4. **转屏顺带重算高度**：`layoutExpanded()` 里 `expanded` 时重算 `fullH`，
   否则整屏后转屏，面板上沿跑到视口外，把手够不着。

验收（Chromium 1440×900，`ptl-harness`）：整屏后 containers = 0…1439，
`elementFromPoint(2, 中线)` 与 `(1437, 中线)` 都命中 `.sjpPtlSlider`；
改成 1000×700 并派发 resize 后 = 0…999 / 高 654；`beforetabchange(0)` 与
`video-osd-hide` 之后没有内联 `height` / `flex-basis` / margin，`expand=false`。

### 收回动画 + 翻墙不跟播 + 长片卡顿（2026-12-06 第三轮）

**1. 收回要做成展开的逆向**（用户：「收回去时也做个收回动画，现在直接一黑就复原」）。
旧实现是 `fadeSlider(0)` 淡出内容 → 高度缩回 → 最后才 `leaveGrid()` 换回条带，中间只剩一块黑底在缩。
现在 `collapse()` = 高度滑回收起值 + `morphToStrip()`：先 `visibleCells()` 记下墙里每格的屏幕位置，
立刻 `leaveGrid()` 换回条带布局，再用 WAAPI 把每个格子 `transform: translate(dx,dy)` +
`width` 动画回条带里的位置（缩略图 `height` 同步）；网格那层深色底用内联 `background-color`
过渡淡出（`.sjpPtlGrid` 的底是类规则，摘类会「啪」一下透明，所以先钉内联值再过渡到 0）。
- 目标位置**解析计算，不量 DOM**：`目标左缘 = 视口左 + 滑块位移 + 内联 left`；
  垂直目标用**当前视口中心** `(vr.top+vr.bottom)/2` —— 用收完之后的条带中心算，首帧会先往上跳
  一次（高度还在过渡，格子的 CSS 锚点是当前高度的 50%），竖向剩下的位移交给高度收缩带着走。
- 收敛判据（Chromium 逐帧采样 `cell.getBoundingClientRect()`）：460ms 内 top/left/width 单调变化，
  无单帧大跳；结束态 `containers` 无内联 `height`/`background-color`，格子无残留内联 `top`/`transform`。

**2. 用户在墙上翻的时候不要跟播——但要照条带那套「浏览态」自己归位**。
`75-loop` 每帧调 `syncExpanded(play)`，播放每到 `interval` 就越一行；翻墙看别处时被硬拽回来。
第一版改成了「永久脱钩」，用户立刻回「改得太过了：滑动后如果一定时间无操作，还是会归位回去」——
所以照条带 `enterBrowse` 的节奏做：`wheel` / `touchmove` / `pointerdown`（`.sjpPtlView` 上）→
`markUserBrowsing()`（`followOff = true` + 重置 `BROWSE_HOLD_MS` 4s 计时器）；计时器到点 →
`followOff = false; lastIndex = -1; syncExpanded(play, true)`（平滑滑回，不是瞬移）。惯性滚动会连着来
一串 `scroll`，每次都重新计时，停手 4s 才归位。`scroll` 事件兜底滚动条/键盘，判定要小心：
- 平滑滚动几千像素能跑 1s 以上，`selfScrollUntil` 时间窗兜不住尾巴；尾巴被当成「用户操作」→
  刚归位完又置 `followOff`，跟播再也不恢复（实测踩到过）。补 `lastScrollDist`：越过时间窗后
  「`|scrollTop - scrollTarget|` 在变小」仍算自己滑的。
- `lastScrollDist` 初值是 `Infinity`，别拿它做「在变小」比较（首帧必真，会把用户第一下滚动吃掉）；
  时间窗外的 `Infinity` 直接按用户处理。
点格子（seek）→ `cancelFollowResume(); followOff=false; lastIndex=-1` 恢复跟播；
`enterGrid`/`leaveGrid`/`collapse` 各取消计时器。`debug().expand` 带 `follow` / `scrollTop`。
验收（729 格 / 1142×740）：滚动 → `follow:false` 且 `scrollTop` 不动；持续每秒滚 400px 5 秒仍不归位；
停手第 4 秒开始从 5000 平滑滑回 412（中间采样到 455），归位后 `follow:true`；播放跳到 500s 后再滚动
一次 → 不被拽走，停手 4.5s 归位到 11482（当前播放行）。

**3. 长片（729 格）拉开特别卡 → 是逐格量 rect，不是写样式。**
`scene-29611` 的 trickplay：`LAYOUT=27x27 / DURATION=9.543 / 6956.8s` → 729 格。CPU profile（变网格那一下）：
`getBoundingClientRect` **333ms**，`layoutExpanded` 只有 1.1ms；整次 pointermove 385ms、longtask 406ms。
- `visibleCells()` 改成**按几何算可见索引区间**：条带态由 `translate`/`step`/`itemW` 反推，
  网格态由 `scrollTop`/`rowH`/`cols` 反推；缩略图高度直接读自己写的 `thumb.style.height`，不再量第二次。
- `layoutExpanded()` 改成**懒排**：`placedRows`（`Uint8Array(rows)`）+ `placeRow(r)` 只给
  「视口上下各 3 行」（`BAND_ROWS`）写定位；滚动、面板长高（`syncExpanded` 每帧调 `layoutBand()`）、
  `scrollToIndex` 目的地都会补排。没排到的格子还停在条带几何（`left = i*step`，几千到几十万像素），
  横向被裁掉、不参与绘制，所以不会露出来。`gridTops` 数组随之删掉，行位置直接 `row*rowH`。
- 结果（Chromium 1142×740，729 格）：385ms → **19.8ms**，longtask 406ms → **0 个**；
  滚到 6000px 后仍能看到 36 格 / 6 列；80 格的页面几何不变（整屏 0…1439、两侧点不到空白）。
