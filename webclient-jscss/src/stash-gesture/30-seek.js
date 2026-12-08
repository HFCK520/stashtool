/*
 * seek 数值与边缘续拖
 * ------------------------------------------------------------------------
 * 一屏跨度、目标百分比、顶到屏幕边缘后的持续推进。
 * 原始位置：emby-client/patches/stashgesture-plugins.js L76-L141
 * 导出：seekSecondsPerScreen, seekGainForSpeed, seekByStep, applySeek,
 *       stopEdgeTimer, startEdgeTimer, updateEdge
 */

import {
    state, SEEK_RATIO, SEEK_MIN_SEC, SEEK_MAX_SEC,
    EDGE_BAND, EDGE_DWELL_MS, EDGE_RATE, EDGE_TICK_MS,
    SEEK_GAIN_SLOW, SEEK_GAIN_FAST, SEEK_SPEED_SLOW, SEEK_SPEED_FAST,
    SEEK_SPEED_EMA, SEEK_STEP_MIN_MS
} from './10-constants.js';
import { positionSlider } from './40-osd.js';

// 一屏横划走多少秒：随片长 1/5，夹在 [60s, 900s]
function seekSecondsPerScreen(durationSec) {
    if (!durationSec || !isFinite(durationSec)) return SEEK_MIN_SEC;
    return Math.max(SEEK_MIN_SEC, Math.min(SEEK_MAX_SEC, durationSec * SEEK_RATIO));
}

// 灵敏度：慢拖 → SEEK_GAIN_SLOW（跟手、好微调），快划 → SEEK_GAIN_FAST（一划扫过更远）。
// 速度用 px/ms，区间之间走 smoothstep，避免临界点突跳。
function seekGainForSpeed(speed) {
    if (!(speed > 0)) return SEEK_GAIN_SLOW;
    var t = (speed - SEEK_SPEED_SLOW) / (SEEK_SPEED_FAST - SEEK_SPEED_SLOW);
    t = Math.max(0, Math.min(1, t));
    t = t * t * (3 - 2 * t);
    return SEEK_GAIN_SLOW + (SEEK_GAIN_FAST - SEEK_GAIN_SLOW) * t;
}

// 把一段手势位移折算成秒，按当前速度增益累加。
// 必须逐段累加，不能拿「总位移 × 当场比例」算：中途变速会把已经走过的距离重算一遍，
// 进度条会在手指下面来回抽。
function seekByStep(stepPx, dtMs) {
    if (!state.perScreenSec || !stepPx) return;
    var w = window.innerWidth || 1;
    var dt = dtMs > SEEK_STEP_MIN_MS ? dtMs : SEEK_STEP_MIN_MS;
    var v = Math.abs(stepPx) / dt;
    state.dragSpeed = state.dragSpeed
        ? state.dragSpeed + (v - state.dragSpeed) * SEEK_SPEED_EMA
        : v;
    state.dragSec += (stepPx / w) * state.perScreenSec * seekGainForSpeed(state.dragSpeed);
}

// 目标位置 = 手势累计（含动态增益）+ 边缘续拖累计；夹在 0-100，并同步回写 extraSec
// （顶到片头/片尾后不再攒「看不见的债」，往回拖立刻跟手）
function applySeek() {
    var slider = positionSlider();
    if (!slider || !state.durationSec) return false;
    var fromDrag = state.dragSec;
    var maxOffset = (100 - state.basePct) / 100 * state.durationSec;
    var minOffset = -state.basePct / 100 * state.durationSec;
    var offsetSec = fromDrag + state.extraSec;
    if (offsetSec > maxOffset) offsetSec = maxOffset;
    else if (offsetSec < minOffset) offsetSec = minOffset;
    state.extraSec = offsetSec - fromDrag;
    state.targetPct = state.basePct + (offsetSec / state.durationSec) * 100;
    // 走原生拖动：进度条跟随、位置文本/缩略图气泡显示目标时间、OSD 自动弹出
    slider.beginEditing(state.targetPct);
    return true;
}

function stopEdgeTimer() {
    if (state.edgeTimer) {
        clearInterval(state.edgeTimer);
        state.edgeTimer = null;
    }
    state.edgeDir = 0;
    state.edgeSince = 0;
}

function startEdgeTimer() {
    if (state.edgeTimer) return;
    state.edgeLastTick = Date.now();
    state.edgeTimer = setInterval(function () {
        if (!state.active || state.mode !== "seek" || !state.edgeDir) {
            stopEdgeTimer();
            return;
        }
        var now = Date.now();
        if (now - state.edgeSince < EDGE_DWELL_MS) {
            state.edgeLastTick = now;
            return;
        }
        // 按真实经过时间推进，定时器抖动不影响速度
        var dt = Math.min(0.5, (now - state.edgeLastTick) / 1000);
        state.edgeLastTick = now;
        state.extraSec += state.edgeDir * state.perScreenSec * EDGE_RATE * dt;
        applySeek();
    }, EDGE_TICK_MS);
}

// 手指顶到左右边缘才开始续拖（用 clientX 判断，不能用 dx：起手点在屏幕中间时 dx 到不了 ±0.9w）
function updateEdge(clientX) {
    var w = window.innerWidth || 1;
    var dir = clientX >= w * EDGE_BAND ? 1 : (clientX <= w * (1 - EDGE_BAND) ? -1 : 0);
    if (dir === state.edgeDir) return;
    stopEdgeTimer();
    if (!dir) return;
    state.edgeDir = dir;
    state.edgeSince = Date.now();
    startEdgeTimer();
}

export {
    seekSecondsPerScreen, seekGainForSpeed, seekByStep, applySeek,
    stopEdgeTimer, startEdgeTimer, updateEdge
};
