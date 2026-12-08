/*
 * 浏览态与惯性收敛
 * ------------------------------------------------------------------------
 * enterBrowse / exitBrowse（按住进入浏览、松手退出）、gainForSpeed、startSettle（惯性滑动收敛到目标位移）、seekSeconds、updateHighlight。
 * 原始位置：assets/preview-timeline/sjp-preview-timeline.js L848-L949
 * 导出：enterBrowse, exitBrowse, nowMs, gainForSpeed, startSettle, seekSeconds, updateHighlight
 */

import { BROWSE_HOLD_MS, GAIN_FAST, GAIN_SLOW, SETTLE_MAX_MS, SETTLE_MIN_MS, SETTLE_MS_PER_PX, SPEED_FAST, SPEED_SLOW, state } from './10-constants.js';
import { global } from './env.js';
import { applyTranslate, secondsForTranslate, translateFor } from './65-geometry.js';
import { seekTo, totalSeconds } from './40-playback.js';

// 拖/滚之后：进入浏览态——条带停在原位让人看缩略图，不改播放进度；
// 停手 BROWSE_HOLD_MS 后自动回到播放位置（滑回去，不是瞬移）。
function enterBrowse() {
    state.settle = null;                // 手又动了：放弃上一条归位滑行
    state.browsing = true;
    if (state.browseTimer) {
        clearTimeout(state.browseTimer);
    }
    state.browseTimer = setTimeout(function () {
        state.browseTimer = null;
        exitBrowse();
        startSettle();                  // 缓动滑回播放位置
    }, BROWSE_HOLD_MS);
}

// 退出浏览态：只清状态。归位动画由 startSettle() 单独起，
// 这样点击 seek / 换片 / 重排不会平白多一段滑行。
function exitBrowse() {
    state.browsing = false;
    if (state.browseTimer) {
        clearTimeout(state.browseTimer);
        state.browseTimer = null;
    }
}

function nowMs() {
    return global.performance && global.performance.now ?
        global.performance.now() : Date.now();
}

// 拖动灵敏度：慢 → 1:1（跟手），快 → GAIN_FAST（一划扫过更远）。
// 速度用 px/ms，区间之间用 smoothstep 过渡，避免临界点突变。
function gainForSpeed(speed) {
    if (!(speed > 0)) {
        return GAIN_SLOW;
    }
    var t = (speed - SPEED_SLOW) / (SPEED_FAST - SPEED_SLOW);
    t = Math.max(0, Math.min(1, t));
    t = t * t * (3 - 2 * t);
    return GAIN_SLOW + (GAIN_FAST - GAIN_SLOW) * t;
}

// 缓动时长按位移算：扫得远也别滑太久。
function settleMsFor(px) {
    return Math.max(SETTLE_MIN_MS,
        Math.min(SETTLE_MAX_MS, SETTLE_MIN_MS + px * SETTLE_MS_PER_PX));
}

// 从浏览位置缓动滑回「正在播放」的位置。
// 时长按像素距离算，逐帧改 shown，onFrame 里用 smoothstep 走完；
// 目标（播放时刻）在滑行途中还在往前走，收尾时再对齐一次。
function startSettle() {
    var view = state.view;
    if (!view || state.translate === null || state.dragging) {
        state.settle = null;
        return;
    }
    var from = secondsForTranslate(state.translate);
    var px = Math.abs(translateFor(from) - translateFor(state.play));
    state.shown = from;
    if (!(px > 1.5)) {
        state.settle = null;            // 本来就在原位
        return;
    }
    state.settle = {
        from: from,
        start: nowMs(),
        dur: settleMsFor(px)
    };
}

// 点击某一格：视频立刻跳过去，条带不瞬移——从当前位置按同一套缓动滚到
// 目标格（和浏览归位一个手感），滚动期间高亮已经钉在目标格上。
function seekSeconds(seconds) {
    var dur = totalSeconds();
    if (!dur) {
        return;
    }
    seconds = Math.max(0, Math.min(dur, seconds));
    exitBrowse();
    state.settle = null;
    var from = state.translate === null ? state.shown : secondsForTranslate(state.translate);
    var fromX = state.translate === null ? translateFor(from) : state.translate;
    var toX = translateFor(seconds);
    var px = Math.abs(toX - fromX);
    // 视频还在旧位置时，时间源上报的旧时刻会把条带拽回去；宽限期内只认目标
    state.seekHold = { to: seconds, at: nowMs() };
    state.play = seconds;
    state.lastSeconds = seconds;
    updateHighlight(seconds);
    seekTo(Math.round(seconds * 10000000));
    if (px > 1.5) {
        state.shown = from;
        state.settle = {
            from: from,
            to: seconds,                // 固定终点：不跟 state.play 漂
            start: nowMs(),
            dur: settleMsFor(px)
        };
    } else {
        state.shown = seconds;
        applyTranslate(toX);
    }
}

// ---------------------------------------------------------------- 播放同步
// 不用 timeupdate + CSS 过渡：浏览器把 currentTime 按 250ms 左右整块刷新，
// 过渡不断被打断，看起来就是一格一格跳。改成 rAF 每帧按墙钟推进 shown，
// 再用真实 currentTime 缓慢纠偏，位移就是匀速的。
// 高亮也按格子索引算：第 i 格的时间标签就是 i*interval，
// 用 seconds/duration*(count-1) 会把后半个片源整体压前一格
// （点第 i 格高亮落在 i-1，看起来像「跳到旁边那张图」）。
function updateHighlight(seconds) {
    var info = state.info;
    var count = state.cells.length;
    if (!info || !info.interval || !count) {
        return;
    }
    var index = Math.min(count - 1, Math.max(0, Math.round(seconds / info.interval)));
    if (index === state.current) {
        return;
    }
    if (state.current >= 0 && state.cells[state.current]) {
        state.cells[state.current].classList.remove("sjpPtlOn");
    }
    if (state.cells[index]) {
        state.cells[index].classList.add("sjpPtlOn");
    }
    state.current = index;
}

export { enterBrowse, exitBrowse, nowMs, gainForSpeed, startSettle, seekSeconds, updateHighlight };
