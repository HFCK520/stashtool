/*
 * 轮询与启动
 * ------------------------------------------------------------------------
 * tick（等播放器就绪、挂按钮、按影片变化重建）、start。
 * 原始位置：assets/preview-timeline/sjp-preview-timeline.js L1190-L1259
 * 导出：tick, start
 */

import { currentItemId, ensurePlaybackManager } from './40-playback.js';
import { findOsd, resetOsdState } from './50-osd.js';
import { doc, state } from './10-constants.js';
import { attachTo, syncBar } from './55-tabbar.js';
import { load } from './60-data.js';
import { bindVideo, layout } from './65-geometry.js';
import { global } from './env.js';
import { addStyles } from './20-styles.js';
import { isGridMode, layoutExpanded } from './58-expand.js';

// ---------------------------------------------------------------- 主循环
function tick() {
    ensurePlaybackManager();
    var osd = findOsd();
    if (!osd) {
        if (state.osd) {
            resetOsdState();
        }
        return;
    }
    if (osd !== state.osd) {
        resetOsdState();
        if (!attachTo(osd)) {
            resetOsdState();
            return;
        }
    }
    if (!state.btn || !state.btn.parentNode) {
        if (!attachTo(osd)) {
            return;
        }
    }

    var itemId = currentItemId();
    if (itemId !== state.itemId) {
        load(itemId);
        return;
    }
    // 自愈：标签都关掉时（selectedTabIndex=-1），残留的按钮选中态会让
    // emby-tabs 把下一次点击当成「点的就是当前标签」→ 直接收起面板。
    if (state.tabs && state.slider && state.tabs.selectedIndex &&
            state.tabs.selectedIndex() === -1) {
        var stale = state.slider.querySelectorAll(".emby-tab-button-active");
        for (var s = 0; s < stale.length; s++) {
            stale[s].classList.remove("emby-tab-button-active");
        }
    }
    if (state.info) {
        bindVideo();
        // 标签容器高度是过渡动画（0 → --videoosd-tabs-height）。几何现在只按
        // 宽度算、垂直居中交给 CSS，所以高度变化不再需要重排——盯着高度重排
        // 反而会在打开/收起动画中间量到半截高度，把条带弹一下。只在宽度
        // 真变了（拖窗/转屏）时才重排。
        if (state.open && state.view) {
            var hostW = state.view.clientWidth;
            if (hostW && Math.abs(hostW - (state.lastHostWidth || 0)) > 8) {
                if (isGridMode()) {
                    layoutExpanded();   // 整屏网格态：按新宽度重排列数
                } else {
                    layout();
                }
                syncBar();          // 尺寸变了：接管的选中条跟着按钮重贴
            }
        }
    }
}

function start() {
    if (global.SJPPreviewTimeline && global.SJPPreviewTimeline.destroy) {
        try {
            global.SJPPreviewTimeline.destroy();
        } catch (e) {
            // ignore
        }
    }
    addStyles();
    state.timer = setInterval(tick, 700);
    doc.addEventListener("viewshow", tick);
    doc.addEventListener("viewbeforeshow", tick);
    global.addEventListener("resize", function () {
        if (state.open) {
            layout();
        }
        if (isGridMode()) {
            layoutExpanded();       // 拉到整屏时：转屏/拖窗后重算列数与格子
        }
    });
    tick();
}

export { tick, start };
