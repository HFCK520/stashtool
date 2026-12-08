/*
 * 常量与状态
 * ------------------------------------------------------------------------
 * doc 引用、样式/类名/标签序号、浏览按住时长、滚轮增益、惯性收敛参数（SETTLE_*）、格子尺寸（GAP/MIN/MAX_ITEM_H/TEXT_H）、重同步上限、state 全量字段、日志。
 * 原始位置：assets/preview-timeline/sjp-preview-timeline.js L35-L124
 * 导出：doc, STYLE_ID, BTN_CLASS, PANEL_CLASS, OPEN_CLASS, TAB_INDEX, BROWSE_HOLD_MS, GAIN_SLOW, GAIN_FAST, SPEED_SLOW, SPEED_FAST, SPEED_EMA, WHEEL_GAIN, SETTLE_MIN_MS, SETTLE_MAX_MS, SETTLE_MS_PER_PX, GAP, MAX_ITEM_H, MIN_ITEM_H, TEXT_H, RESYNC_LIMIT, state, log
 */

import { global } from './env.js';

var doc = global.document;
// 诊断用版本号：客户端的 __ptl_ 探针会把它带上，服务端日志能确认「真机上跑的是哪一版」
var BUILD = "d1206c";

var STYLE_ID = "sjpPtlStyle";
var BTN_CLASS = "sjpPtlTab";
var PANEL_CLASS = "sjpPtlPanel";
var OPEN_CLASS = "sjpPtlOpen";
var TAB_INDEX = 6;                 // OSD 现有 0..5，预览排最后

var BROWSE_HOLD_MS = 4000;                // 拖/滚之后停留多久再回到播放位置
// 动态灵敏度：慢慢拖时 1:1（跟手），划得快时放大到 GAIN_FAST——
// 一屏约 5 格，恒定的 1:1 够不到远处镜头，恒定放大又跟不住手。
var GAIN_SLOW = 1;                       // 慢速：手指 1px → 带子 1px
var GAIN_FAST = 2.5;                     // 快速：手指 1px → 带子 2.5px
var SPEED_SLOW = 0.15;                   // px/ms：低于此速算「慢慢拖」
var SPEED_FAST = 0.9;                    // px/ms：高于此速算「划得快」
var SPEED_EMA = 0.5;                     // 速度估计的一阶平滑（0~1，越大越跟手）
var WHEEL_GAIN = 1.5;                    // 滚轮/触控板一格事件的位移倍率
var SETTLE_MIN_MS = 240;                 // 归位滑行时长下限
var SETTLE_MAX_MS = 780;                 // 归位滑行时长上限（扫得远也别滑太久）
var SETTLE_MS_PER_PX = 0.6;              // 每多滑 1px 加多少毫秒
var SEEK_HOLD_MS = 2000;                 // 点击 seek 后，等视频真正到位的宽限期（期间不让时间源把条带拉回旧位置）
var GAP = 10;                            // 格间距（px）
var MAX_ITEM_H = 132;                    // 缩略图最高
var MIN_ITEM_H = 72;
var TEXT_H = 22;                         // 图下时刻行高
var RESYNC_LIMIT = 0.8;                  // 与 video.currentTime 差多少秒就硬对齐

var state = {
    pm: null,
    pmLoading: false,
    osd: null,
    btn: null,
    panel: null,
    tabs: null,
    slider: null,
    containers: null,
    // 胶片带
    view: null,
    sliderEl: null,
    cells: [],
    video: null,
    info: null,
    itemId: "",
    token: 0,
    open: false,
    // 关标签：和原版一样先让容器高度收 0.4s，收完（transitionend / 兜底定时器）
    // 再 hide + 摘面板；closing 只在这段过渡里为真。
    closing: false,
    closeTimer: null,
    boundContainers: null,
    boundContainersHandler: null,
    boundOsdNode: null,
    boundOsdHandler: null,
    current: -1,
    // 几何/时间
    itemW: 0,
    itemH: 0,
    step: 0,
    span: 0,
    translate: null,
    duration: 0,
    lastSeconds: -1,
    lastHostHeight: 0,
    lastHostWidth: 0,
    // 动画：rAF 逐帧推算，不经 CSS 过渡
    raf: null,
    lastFrame: 0,
    shown: 0,          // 条带锚定的时刻（浏览态下 = 视口正中）
    play: 0,           // 真实播放时刻：高亮只认它，与浏览位置无关
    natSec: -1,
    natAt: 0,
    // 交互
    dragging: false,
    dragPointer: null,
    dragStartX: 0,
    dragMoved: false,
    dragTarget: 0,     // 拖动累积目标（浮点 px，避免亚像素增量被丢掉）
    dragLastX: 0,
    dragLastT: 0,
    dragSpeed: null,   // px/ms 的平滑估计，决定当前灵敏度
    // 浏览态：只平移带子看缩略图，不改播放进度；停手 BROWSE_HOLD_MS 后自动跟播
    browsing: false,
    browseTimer: null,
    // 归位滑行：{from, start, dur}，点击 seek 时带固定终点 {from, to, start, dur}。
    // 浏览结束时用它把带子缓动滑回播放位置，而不是下一帧直接瞬移过去。
    settle: null,
    // 点击 seek 后的宽限：{to, at}。视频还没 seek 到位时，时间源上报的
    // 旧位置会把条带拉回去，这段时间忽略它。
    seekHold: null
};

function log() {
    try {
        if (!global.console) {
            return;
        }
        var args = ["[SJP 预览]"].concat(Array.prototype.slice.call(arguments));
        (console.log || console.warn).apply(console, args);
    } catch (e) {
        // 客户端 console 不可用时静默
    }
}

export { doc, BUILD, STYLE_ID, BTN_CLASS, PANEL_CLASS, OPEN_CLASS, TAB_INDEX, BROWSE_HOLD_MS, GAIN_SLOW, GAIN_FAST, SPEED_SLOW, SPEED_FAST, SPEED_EMA, WHEEL_GAIN, SETTLE_MIN_MS, SETTLE_MAX_MS, SETTLE_MS_PER_PX, SEEK_HOLD_MS, GAP, MAX_ITEM_H, MIN_ITEM_H, TEXT_H, RESYNC_LIMIT, state, log };
