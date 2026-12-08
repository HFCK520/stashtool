/*
 * 常量与状态
 * ------------------------------------------------------------------------
 * 诊断版本号、提示条/角标样式 id、长按与 seek 的几何参数、手势状态。
 * 原始位置：emby-client/patches/stashgesture-plugins.js L9-L45（AMD 版）
 * 导出：BUILD, HINT_ID, STYLE_ID, MULTIPLY_ID, LONG_PRESS_MS, TICKS_PER_SEC,
 *       SEEK_RATIO, SEEK_MIN_SEC, SEEK_MAX_SEC, EDGE_BAND, EDGE_DWELL_MS,
 *       EDGE_RATE, EDGE_TICK_MS, SWIPE_START, VERTICAL_START, state, log
 */

import { global, doc } from './env.js';

// 诊断用版本号：真机排查时和 dist 的 *.sha256 对照，确认跑的是哪一版
var BUILD = "sg2";

var HINT_ID = "stashGestureHint";
var STYLE_ID = "stashGestureStyle";
var MULTIPLY_ID = "stashGestureMultiply";

var LONG_PRESS_MS = 700;

// 单位：Emby web 内部 ticks 是 .NET TimeSpan，1 秒 = 1e7 ticks
//   osdcontroller.getStep = 1e7 / runtimeTicks * 100 → 每 1 秒占滑块的百分比
//   osdcontroller 把 positionTicks / 1e4 当毫秒用（→ 1e7/秒）
//   playbackmanager.getCurrentTicks = 1e4 × player.currentTime()（本地播放器返毫秒）
// ⚠️ 曾按 1e4 换算（把 ticks 当毫秒）：满屏只动 0.0015%，进度条看着不动也提交不了 seek。
var TICKS_PER_SEC = 10000000;

// 横划跨度随片长走：一屏 ≈ 片长的 1/5，上下钳制保住手感与精度。
//   下限 60s：几分钟的短片也要能细调；上限 900s：再大每像素就超过 0.5s，微调不准。
var SEEK_RATIO = 0.2;
var SEEK_MIN_SEC = 60;
var SEEK_MAX_SEC = 900;

// 边缘续拖：手指顶到屏幕左右边缘（外 10%）按住不动，超过 400ms 后按 0.2 倍一屏跨度/秒继续推进
//   1.5 倍太快（2h 片 ≈ 22 分钟/秒，一眨眼飞过半部片），0.5 仍嫌快，降到 0.2 ≈ 3 分钟/秒。
//   BAND/DWELL/RATE/TICK 都能单独调，节奏不满意先动 RATE。
var EDGE_BAND = 0.9;          // clientX ≥ 0.9w 或 ≤ 0.1w 算顶到边缘
var EDGE_DWELL_MS = 400;
var EDGE_RATE = 0.2;          // 每秒推进多少个「一屏跨度」
var EDGE_TICK_MS = 60;

// 横拖 seek 的灵敏度跟手指速度走（照预览时间轴的 gainForSpeed）：
//   慢慢拖 → SEEK_GAIN_SLOW（每像素走得少，好微调）；快速划 → SEEK_GAIN_FAST（一划扫过更远）。
//   速度区间之间用 smoothstep 过渡，避免临界点突变。
//   注意增益乘的基准是「一屏跨度 / 屏宽」，所以 1 就是原来那套 1:1 手感。
var SEEK_GAIN_SLOW = 0.7;
var SEEK_GAIN_FAST = 3;
var SEEK_SPEED_SLOW = 0.15;   // px/ms：低于此速算「慢慢拖」
var SEEK_SPEED_FAST = 0.9;    // px/ms：高于此速算「划得快」
var SEEK_SPEED_EMA = 0.45;    // 速度估计的一阶平滑（0~1，越大越跟手）
var SEEK_STEP_MIN_MS = 12;    // 单段位移的时间下限：同一帧里连发的 move 不算瞬时高速

var SWIPE_START = 20;
var VERTICAL_START = 60;

var state = {
    // 生命周期
    starting: false, installed: false,
    pm: null, pmLoading: false, vm: null, vmLoading: false,
    // 手势现场
    active: false,
    startX: 0, startY: 0,
    baseRate: 1, baseVolume: 50, baseBrightness: 50, baseTicks: 0,
    mode: null,
    longPressTimer: null,
    durationTicks: 0,
    basePct: 0,
    targetPct: null,
    // seek 用：片长（秒）、一屏跨度（秒）、手势累计秒数（含动态增益）、
    //          边缘续拖累加、上一段位移的坐标/时间与平滑速度
    durationSec: 0, perScreenSec: 0, dragSec: 0, extraSec: 0,
    dragLastX: 0, dragLastT: 0, dragSpeed: 0,
    edgeDir: 0, edgeSince: 0, edgeTimer: null, edgeLastTick: 0
};

function log(msg) {
    try {
        console.log("[stashgesture] " + msg);
    } catch (e) { /* ignore */ }
}

export {
    BUILD, HINT_ID, STYLE_ID, MULTIPLY_ID, LONG_PRESS_MS, TICKS_PER_SEC,
    SEEK_RATIO, SEEK_MIN_SEC, SEEK_MAX_SEC,
    EDGE_BAND, EDGE_DWELL_MS, EDGE_RATE, EDGE_TICK_MS,
    SEEK_GAIN_SLOW, SEEK_GAIN_FAST, SEEK_SPEED_SLOW, SEEK_SPEED_FAST,
    SEEK_SPEED_EMA, SEEK_STEP_MIN_MS,
    SWIPE_START, VERTICAL_START, state, log
};
