# Stash 客户端 · 播放手势

> 从重打包客户端（`emby-client`）的 AMD 插件搬到服务端「个性化管理」的那一条。
> 客户端包里不再有 `modules/stashgesture/plugin.js` 与 `videoosd.html` 的 2× 角标，
> 改手势只改这里，`node build.mjs stash-gesture` + `tools/deploy.py --apply` 即可。

## 条目信息

| 项 | 值 |
|---|---|
| 线上条目名 | `Stash 客户端手势`（「个性化管理」里按名字匹配） |
| 产物文件 | `dist/stash-gesture.js` · 556 行 / 16.5 KB |
| 迁移前源码 | `assets/stash-gesture/stashgesture-plugins.js`（AMD 插件，375 行）；`assets/stash-gesture/playback-multiply.html`（2× 角标片段） |
| 模块 | 7 个文件 / 源码共 730 行 |
| 构建 | `node build.mjs stash-gesture` |
| 部署 | `python3 tools/deploy.py --only stash-gesture --apply`（新建加 `--add-missing`） |
| 测试 | `node tools/gesture-smoke.mjs`（stub DOM + emby-slider + `Emby.importModule`，32 项，拖动按 16ms/步模拟真实手速） |
| 生效条件 | 非 TV 布局、设备有触摸点（`navigator.maxTouchPoints > 0`）、本地播放器在放视频 |

## 模块表

| 文件 | 标题 | 职责 |
|---|---|---|
| `env.js` | 运行环境 | `window` / `document` 引用 |
| `10-constants.js` | 常量与状态 | 诊断版本号 `BUILD`、样式/元素 id、长按 700ms、ticks 单位（1 秒 = 1e7）、一屏跨度 `clamp(片长×0.2, 60s, 900s)`、边缘续拖参数、横拖动态灵敏度（`SEEK_GAIN_*` / `SEEK_SPEED_*`）、滑动阈值、`state`、`log` |
| `20-modules.js` | Emby 模块接入 | `Emby.importModule` 封装（未就绪重试）、`layoutmanager` 判 TV、`viewmanager` 预载、`playbackmanager` 懒加载、`usable()`、音量/亮度读取 |
| `30-seek.js` | seek 数值与边缘续拖 | `seekSecondsPerScreen`、`seekGainForSpeed`（慢拖精细/快划扫远的 smoothstep 增益）、`seekByStep`（逐段位移按当时手速累加）、`applySeek`（目标百分比 + 夹取 + `beginEditing`）、边缘定时器与方向判定 |
| `40-osd.js` | OSD 与屏幕浮层 | `positionSlider`（emby-slider）、`showNativeOsd`（viewmanager 优先、DOM 兜底）、预览时间轴打开时让位、OSD 控件白名单、2× 角标（运行期插入）、音量/亮度提示条 |
| `50-touch.js` | 触摸手势 | 长按 2×（优先于横滑，松手还原）、横拖 seek、右半屏音量、左半屏亮度、松手 `endEditing(true, pct)` 提交 |
| `main.js` | 入口 | 等 Emby 就绪 → 判 TV → 预载 viewmanager → 加载 playbackmanager → 挂 touch 监听；`window.__stashGesture` 防重复安装 |

## 行为

- **长按 700ms → 2×**（松手还原），顶部显示 ▶▶▶ 流光角标。
- **全屏任意位置横拖 → seek**：一屏跨度 = `clamp(片长×0.2, 60s, 900s)`；滑动中 `slider.beginEditing(pct)` 进入原生拖动态（进度条/气泡/OSD 跟随），松手 `setValue + endEditing(true, pct)` 由原生 `change` → `playbackManager.seekPercent()` 提交并震 10ms。
- **横拖灵敏度跟手速走**（照预览时间轴的 `gainForSpeed`）：慢拖 ≈0.7 倍（1px 走得少，好微调到秒），快划放大到 3 倍（一划扫过大半部片），中间 smoothstep 过渡。按增量逐段累加，中途变速不会把走过的距离重算一遍。阈值：`SEEK_SPEED_SLOW` 0.15 px/ms、`SEEK_SPEED_FAST` 0.9 px/ms。
- **边缘续拖**：手指顶到左右边缘（`clientX ≥ 0.9w` 或 `≤ 0.1w`）按住 >400ms，按 **0.2** 倍一屏跨度/秒推进（2h 片 ≈ 3 分钟/秒）；离开边缘或松手即停。节奏太快/太慢先调 `EDGE_RATE`。
- **右半屏上下滑 → 音量；左半屏上下滑 → 亮度**。
- **让位**：OSD 自带滑块 / `input` / `button` / `a`、SJP 预览时间轴（`.sjpPtlPanel` / `.sjpPtlTab`）以及预览面板打开时（`.sjpPtlOpen`），都不抢手势。

## 坑

- **ticks 单位是 1 秒 = 1e7**（`osdcontroller.getStep = 1e7 / runtimeTicks * 100`；`getCurrentTicks = 1e4 × player.currentTime()`，本地播放器返毫秒）。写成 1e4 的表现是「进度条弹出但不动、松手不 seek」，不是跳错位置。
- **服务端脚本没有 AMD 上下文**：`new Function(content)()` 执行，`define` 不存在，必须走 `window.Emby.importModule("...")`（playbackmanager 路径已验证；layoutmanager 是 `./modules/layoutmanager.js`，viewmanager 是 `./modules/viewmanager/viewmanager.js`）。
- **2× 角标不再依赖客户端 DOM**：原来插在 `videoosd.html` 的视图首行，现在运行期创建 `#stashGestureMultiply`（fixed 置顶居中，自带样式）。
- **过渡期别和新旧两份同时开**：客户端包里还带旧手势时，本条目要设 `off`，否则双份监听 = 双倍 seek。客户端换版后再改 `forced_on`。
- **TV 布局直接跳过**（`layoutManager.tv`）；拿不到 layoutmanager 时按非 TV 处理（这套只服务手机/平板）。
- **动态增益必须逐段累加**：`seekByStep(step, dt)` 只吃增量，`applySeek` 读 `state.dragSec`。别改回「总位移 × 当场增益」——中途变速会把已经走过的距离重算一遍，进度条会在手指下面抽。夹取后只回写 `extraSec`，`dragSec` 保留原值，往回拖才跟手。
- **测手势要分步拖动**：`Date.now()` 算速度，一次 `tm()` 甩到终点会被判成极快（吃满 3 倍增益）。`tools/gesture-smoke.mjs` 的 `swipe()` 每 16ms 走一步，就是为了复现 60Hz touchmove 的真实速度。
