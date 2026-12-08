/*
 * OSD 元素定位
 * ------------------------------------------------------------------------
 * findOsd（Emby 播放器 OSD 容器）+ resetOsdState。
 * 原始位置：assets/preview-timeline/sjp-preview-timeline.js L348-L397
 * 导出：findOsd, resetOsdState
 */

import { doc, state } from './10-constants.js';
import { stopLoop } from './75-loop.js';

// ---------------------------------------------------------------- OSD
// OSD 收起时本身带 `hide`（正常状态），不能拿它当「没有播放器」的判据；
// 只跳过被隐藏的旧 view（Emby 切页面时旧 view 还在 DOM 里）。
function findOsd() {
    var list = doc.querySelectorAll(".videoOsdBottom");
    var fallback = null;
    for (var i = 0; i < list.length; i++) {
        var node = list[i];
        var view = node.parentElement;
        if (view && view.classList &&
                (view.classList.contains("hide") || view.classList.contains("page-hidden"))) {
            continue;
        }
        fallback = node;
    }
    return fallback;
}

function resetOsdState() {
    if (state.browseTimer) {
        clearTimeout(state.browseTimer);
        state.browseTimer = null;
    }
    if (state.closeTimer) {
        clearTimeout(state.closeTimer);
        state.closeTimer = null;
    }
    state.closing = false;
    if (state.boundContainers && state.boundContainersHandler) {
        state.boundContainers.removeEventListener("transitionend", state.boundContainersHandler);
    }
    state.boundContainers = null;
    state.boundContainersHandler = null;
    if (state.boundOsdNode && state.boundOsdHandler) {
        var evs = ["touchstart", "touchmove", "touchend", "touchcancel"];
        for (var i = 0; i < evs.length; i++) {
            state.boundOsdNode.removeEventListener(
                evs[i], state.boundOsdHandler, { passive: true });
        }
    }
    state.boundOsdNode = null;
    state.boundOsdHandler = null;
    state.browsing = false;
    state.settle = null;
    state.seekHold = null;
    state.osd = null;
    state.btn = null;
    state.panel = null;
    state.tabs = null;
    state.slider = null;
    state.containers = null;
    state.view = null;
    state.sliderEl = null;
    state.cells = [];
    state.video = null;
    state.info = null;
    state.itemId = "";
    state.open = false;
    state.current = -1;
    state.itemW = 0;
    state.itemH = 0;
    state.step = 0;
    state.span = 0;
    state.translate = null;
    state.duration = 0;
    state.lastSeconds = -1;
    state.lastHostHeight = 0;
    state.lastHostWidth = 0;
    state.shown = 0;
    state.play = 0;
    state.dragging = false;
    stopLoop();
}

export { findOsd, resetOsdState };
