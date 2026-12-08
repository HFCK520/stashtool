/*
 * 触摸手势
 * ------------------------------------------------------------------------
 * 长按 2×（松手还原）/ 全屏横拖 seek（驱动原生 OSD 进度条）/ 右半屏音量 / 左半屏亮度。
 * 原始位置：emby-client/patches/stashgesture-plugins.js L240-L363
 * 导出：onTouchStart, onTouchMove, onTouchEnd
 */

import {
    state, LONG_PRESS_MS, TICKS_PER_SEC, SWIPE_START, VERTICAL_START, log
} from './10-constants.js';
import {
    currentPlayer, usable, volumeOf, brightnessOf
} from './20-modules.js';
import {
    positionSlider, showNativeOsd, previewPanelOpen, onOsdControl, setMultiply, showHint
} from './40-osd.js';
import { applySeek, seekByStep, seekSecondsPerScreen, stopEdgeTimer, updateEdge } from './30-seek.js';

function vibrate(ms) {
    try {
        if (window.navigator && window.navigator.vibrate) window.navigator.vibrate(ms);
    } catch (e) { /* ignore */ }
}

function onTouchStart(e) {
    if (!e || e.touches.length !== 1) return;
    if (!usable()) return;
    // 预览时间轴打开时不抢手势（浏览缩略图 vs seek 的取舍）
    if (previewPanelOpen()) return;
    if (onOsdControl(e.target)) return;

    var p = currentPlayer();
    var t = e.touches[0];
    state.active = true;
    state.startX = t.clientX;
    state.startY = t.clientY;
    state.mode = null;
    state.baseRate = 1;
    state.baseVolume = volumeOf(p);
    state.baseBrightness = brightnessOf(p);
    state.targetPct = null;
    try {
        state.baseTicks = state.pm.getCurrentTicks(p) || 0;
        state.durationTicks = state.pm.duration(p) || 0;
    } catch (err) {
        state.baseTicks = 0;
        state.durationTicks = 0;
    }
    // 原生滑块认的是 0-100 百分比，起始值按当前位置换算
    state.basePct = state.durationTicks
        ? Math.max(0, Math.min(100, (state.baseTicks / state.durationTicks) * 100))
        : 0;
    state.durationSec = state.durationTicks / TICKS_PER_SEC;
    state.perScreenSec = seekSecondsPerScreen(state.durationSec);
    state.extraSec = 0;
    // 横拖 seek 的累计量与速度估计：起点、起点时刻都从这里算，
    // 起手那一段的 dt 是「按下到第一下移动」的真实间隔，避免把起手抖动当高速。
    state.dragSec = 0;
    state.dragSpeed = 0;
    state.dragLastX = t.clientX;
    state.dragLastT = Date.now();
    stopEdgeTimer();
    try {
        state.baseRate = state.pm.getPlaybackRate(p) || 1;
    } catch (err) { /* ignore */ }

    if (state.longPressTimer) clearTimeout(state.longPressTimer);
    state.longPressTimer = setTimeout(function () {
        if (!state.active || state.mode) return;
        state.mode = "rate";
        vibrate(15);
        try {
            state.pm.setPlaybackRate(state.baseRate * 2, p);
        } catch (err) { /* ignore */ }
        setMultiply(true);
    }, LONG_PRESS_MS);
}

function onTouchMove(e) {
    if (!state.active || !e || e.touches.length !== 1) return;
    if (state.mode === "rate") return;
    var p = currentPlayer();
    if (!p) return;

    var t = e.touches[0];
    var dx = t.clientX - state.startX;
    var dy = t.clientY - state.startY;
    var w = window.innerWidth;
    var h = window.innerHeight;

    // 全屏任意位置横滑 = seek；纵向明显偏大才归给音量/亮度（1.2 倍余量防斜滑误判）
    if (!state.mode) {
        if (state.durationTicks && positionSlider() && Math.abs(dx) > SWIPE_START && Math.abs(dx) > Math.abs(dy) * 1.2) {
            state.mode = "seek";
            showNativeOsd();
            log("seek start basePct=" + state.basePct.toFixed(2) + " dur=" + state.durationTicks);
            if (state.longPressTimer) { clearTimeout(state.longPressTimer); state.longPressTimer = null; }
        } else if (Math.abs(dy) > VERTICAL_START && Math.abs(dy) > Math.abs(dx) * 1.2) {
            state.mode = state.startX > w / 2 ? "volume" : "bright";
            if (state.longPressTimer) { clearTimeout(state.longPressTimer); state.longPressTimer = null; }
        }
    }

    if (state.mode === "seek") {
        if (!state.durationSec) return;
        // 增量累加：每段位移按当时的手速给增益，慢拖精细、快划扫远
        var now = Date.now();
        var step = t.clientX - state.dragLastX;
        var dt = now - state.dragLastT;
        state.dragLastX = t.clientX;
        state.dragLastT = now;
        if (step) seekByStep(step, dt);
        if (!applySeek()) {
            log("seek skipped: slider missing dur=" + state.durationTicks);
            return;
        }
        updateEdge(t.clientX);
    } else if (state.mode === "volume") {
        var vol = state.baseVolume - (dy / h) * 120;
        vol = Math.max(0, Math.min(100, vol));
        try {
            state.pm.setVolume(Math.round(vol), p);
        } catch (err) { /* ignore */ }
        showHint("音量 " + Math.round(vol) + "%");
    } else if (state.mode === "bright") {
        var br = state.baseBrightness - (dy / h) * 120;
        br = Math.max(0, Math.min(100, br));
        try {
            state.pm.setBrightness(Math.round(br), p);
        } catch (err) { /* ignore */ }
        showHint("亮度 " + Math.round(br) + "%");
    }
}

function onTouchEnd() {
    if (!state.active) return;
    var p = currentPlayer();
    stopEdgeTimer();
    if (state.longPressTimer) {
        clearTimeout(state.longPressTimer);
        state.longPressTimer = null;
    }
    if (state.mode === "rate" && p) {
        try {
            state.pm.setPlaybackRate(state.baseRate, p);
        } catch (err) { /* ignore */ }
        setMultiply(false);
    } else if (state.mode === "seek") {
        var slider = positionSlider();
        if (slider && state.targetPct !== null && Math.abs(state.targetPct - state.basePct) >= 0.05) {
            slider.setValue(state.targetPct);
            // 原生 change 事件 → playbackManager.seekPercent(value)
            slider.endEditing(true, state.targetPct);
            vibrate(10);
        } else if (slider && slider.dragging) {
            slider.cancelEditing();
        }
    }
    state.active = false;
    state.mode = null;
    state.targetPct = null;
}

export { onTouchStart, onTouchMove, onTouchEnd };
