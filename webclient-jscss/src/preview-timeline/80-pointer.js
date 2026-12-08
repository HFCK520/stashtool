/*
 * 指针与滚轮交互
 * ------------------------------------------------------------------------
 * stopTouchBubble、onPointerDown / onPointerMove / onPointerUp（拖动 + 惯性 + 松手 seek）、onWheel。
 * 原始位置：assets/preview-timeline/sjp-preview-timeline.js L1082-L1187
 * 导出：stopTouchBubble, onPointerDown, onPointerMove, onPointerUp, onWheel
 */

import { SPEED_EMA, WHEEL_GAIN, state } from './10-constants.js';
import { enterBrowse, exitBrowse, gainForSpeed, nowMs, seekSeconds } from './70-browse.js';
import { applyTranslate, secondsAtX } from './65-geometry.js';
import { isGridMode } from './58-expand.js';

// ---------------------------------------------------------------- 交互
// 鼠标 / 触屏 / 触控笔共用一套：按下拖动只平移带子（浏览缩略图），
// 松手不吸附、不改播放时间，停手几秒后条带自己滑回播放位置；
// 没拖动就按点击处理，跳到点中那一格。触屏靠 touch-action:pan-y 把横向手势
// 留给自己，纵向仍交给浏览器。
// 把触屏事件截在条带内部：客户端手势插件（document 冒泡监听）拿不到就不会 seek。
// 只 stopPropagation，不 preventDefault——原生滚动/双击等行为照旧。
function stopTouchBubble(event) {
    event.stopPropagation();
}

function onPointerDown(event) {
    if (isGridMode()) {
        return;                         // 整屏网格：交给浏览器原生纵向滚动 / 点格子
    }
    if (event.pointerType === "mouse" && event.button !== 0) {
        return;
    }
    if (!state.view || state.translate === null) {
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    state.dragging = true;
    state.dragMoved = false;
    state.settle = null;                // 中途按住：停在当前（可能正在滑的）位置
    state.dragPointer = event.pointerId;
    state.dragStartX = event.clientX;
    state.dragTarget = state.translate;
    state.dragLastX = event.clientX;
    state.dragLastT = nowMs();
    state.dragSpeed = null;
    state.view.classList.add("sjpPtlDragging");
    try {
        state.view.setPointerCapture(event.pointerId);
    } catch (e) {
        // 老客户端没有 pointer capture
    }
    state.view.addEventListener("pointermove", onPointerMove);
    state.view.addEventListener("pointerup", onPointerUp);
    state.view.addEventListener("pointercancel", onPointerUp);
}

function onPointerMove(event) {
    if (!state.dragging) {
        return;
    }
    var now = nowMs();
    var moveX = event.clientX;
    if (!state.dragMoved && Math.abs(moveX - state.dragStartX) < 4) {
        return;
    }
    state.dragMoved = true;
    var step = moveX - state.dragLastX;      // 本次增量，不是距按下的总位移
    var dt = Math.max(1, now - state.dragLastT);
    state.dragLastX = moveX;
    state.dragLastT = now;
    if (step) {
        // 速度估计（px/ms）：一阶平滑，单个事件抖一下不会让带子蹦一格
        var v = Math.abs(step) / dt;
        state.dragSpeed = state.dragSpeed === null ? v :
            state.dragSpeed + (v - state.dragSpeed) * SPEED_EMA;
    }
    // 增量累积：慢拖 1:1 跟手，快划放大到 GAIN_FAST。
    // 取回 applyTranslate 的结果，拖到两端被 clamp 后不会和手指较劲。
    state.dragTarget = applyTranslate(state.dragTarget + step * gainForSpeed(state.dragSpeed));
    if (event.cancelable) {
        event.preventDefault();
    }
}

function onPointerUp(event) {
    if (!state.dragging) {
        return;
    }
    state.dragging = false;
    state.view.removeEventListener("pointermove", onPointerMove);
    state.view.removeEventListener("pointerup", onPointerUp);
    state.view.removeEventListener("pointercancel", onPointerUp);
    try {
        state.view.releasePointerCapture(state.dragPointer);
    } catch (e) {
        // ignore
    }
    state.dragPointer = null;
    if (state.view) {
        state.view.classList.remove("sjpPtlDragging");
    }
    if (!state.view || state.translate === null) {
        return;
    }
    if (state.dragMoved) {
        enterBrowse();                  // 拖动：只看不动，停手后自动跟播
        return;
    }
    // 点击：跳到点中那一格（Stash 原版就是拖动和点击都支持）
    if (event && typeof event.clientX === "number") {
        var rect = state.view.getBoundingClientRect();
        var x = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
        exitBrowse();
        seekSeconds(secondsAtX(x));
    }
}

function onWheel(event) {
    if (isGridMode()) {
        return;                         // 整屏网格：滚轮归容器自己滚
    }
    if (!state.view || state.translate === null) {
        return;
    }
    var delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) {
        return;
    }
    event.preventDefault();
    applyTranslate(state.translate - delta * WHEEL_GAIN);
    enterBrowse();                      // 滚轮同样只看不动
}

export { stopTouchBubble, onPointerDown, onPointerMove, onPointerUp, onWheel };
