/*
 * 几何：格子高度、位移与中心点
 * ------------------------------------------------------------------------
 * bindVideo、layout（按视口高度算每格高度与总宽）、translateFor / applyTranslate / secondsForTranslate / centerIndex / secondsAtX。
 * 原始位置：assets/preview-timeline/sjp-preview-timeline.js L709-L844
 * 导出：bindVideo, layout, translateFor, applyTranslate, secondsForTranslate, centerIndex, secondsAtX
 */

import { GAP, MAX_ITEM_H, MIN_ITEM_H, doc, state } from './10-constants.js';
import { positionTicks } from './40-playback.js';

function bindVideo() {
    var video = doc.querySelector("video");
    if (!video || video === state.video) {
        return;
    }
    state.video = video;
}

// ---------------------------------------------------------------- 几何
function layout() {
    var info = state.info;
    var view = state.view;
    if (!info || !view || !state.cells.length) {
        return;
    }
    // 浏览态下重排：记住正中那一格，几何算完再把它贴回正中，
    // 否则 resize 会把带子弹回播放位置。
    var browsedIndex = state.browsing ? centerIndex() : -1;
    // 一格多高：只按视口宽度走（一屏约 5 格），不再掺 clientHeight。
    // 面板高度是 0 → --videoosd-tabs-height 的 .4s 过渡，打开瞬间量到的是
    // 动画中间值；掺进去就会「先按中间高度排一次、过渡完再排一次」，
    // 看起来就是条带整体弹一下。垂直居中已经交给 CSS，这里只管尺寸。
    // 窄屏（平板竖屏 / 小窗）按「一屏约 5 格」压宽度，别让格子大得只剩 3 个。
    var aspect = info.cw / info.ch;
    var byWidth = (view.clientWidth || 1000) / 5.2 / aspect;
    var itemH = Math.round(Math.min(MAX_ITEM_H,
        Math.max(MIN_ITEM_H, byWidth)));
    var scale = itemH / info.ch;
    var itemW = Math.max(1, Math.round(info.cw * scale));
    var bgW = info.cols * info.cw * scale;
    var bgH = info.rows * info.ch * scale;
    var step = itemW + GAP;

    for (var i = 0; i < state.cells.length; i++) {
        var cell = state.cells[i];
        var thumb = cell.firstChild;
        cell.style.left = (i * step) + "px";
        cell.style.width = itemW + "px";
        thumb.style.height = itemH + "px";
        thumb.style.backgroundSize = bgW + "px " + bgH + "px";
        thumb.style.backgroundPosition =
            (-(i % info.cols) * itemW) + "px " +
            (-Math.floor(i / info.cols) * itemH) + "px";
    }

    state.itemW = itemW;
    state.itemH = itemH;
    state.step = step;
    state.span = (state.cells.length - 1) * step;
    state.lastHostWidth = view.clientWidth || 0;
    state.lastHostHeight = view.clientHeight || 0;   // 仅排障用，几何不再依赖它

    // 尺寸变了：按当前时间重新贴一次
    state.translate = null;             // 几何全变，强制重写 transform
    if (browsedIndex >= 0) {
        var baseX = (view.clientWidth || 0) / 2 - itemW / 2;
        var keep = baseX - browsedIndex * step;
        state.shown = secondsForTranslate(keep);
        applyTranslate(keep);
    } else if (state.settle) {
        // 归位滑行中：接着滑，别被 resize 打断回播放位置
        applyTranslate(translateFor(state.shown));
    } else {
        var seconds = state.lastSeconds > 0 ? state.lastSeconds : positionTicks() / 10000000;
        state.shown = seconds;
        applyTranslate(translateFor(seconds));
    }
}

// 时刻 → 第几格（浮点）：第 i 格的时间标签是 i*interval。
// 整条带的坐标一律按「格子索引」算，不按 seconds/duration 拉伸——
// 后者把首格锚在 0、末格锚在 duration，而末格实际只到 (count-1)*interval，
// 于是后半个片源整体偏到前一格（点击第 i 格，高亮跑 i-1、带子也差半格到一格）。
function indexAtSeconds(seconds) {
    var info = state.info;
    var count = state.cells.length;
    if (!info || !info.interval || count < 2) {
        return 0;
    }
    return Math.max(0, Math.min(count - 1, seconds / info.interval));
}

// 时间 → 平移量：i=0 首格居中，i=count-1 末格居中
function translateFor(seconds) {
    var view = state.view;
    if (!view || !state.span || !state.step) {
        return 0;
    }
    var half = view.clientWidth / 2;
    return half - state.itemW / 2 - indexAtSeconds(seconds) * state.step;
}

function applyTranslate(target) {
    var view = state.view;
    var sliderEl = state.sliderEl;
    if (!view || !sliderEl) {
        return target;
    }
    var base = view.clientWidth / 2 - state.itemW / 2;
    var clamped = Math.max(base - state.span, Math.min(base, target));
    if (Math.abs(clamped - (state.translate === null ? 1e9 : state.translate)) < 0.35) {
        return clamped;             // 亚像素抖动不写 DOM
    }
    sliderEl.style.transform = "translateX(" + clamped + "px)";
    state.translate = clamped;
    return clamped;
}

// 平移量反推时刻（拖动时用）：与 translateFor 同一套索引轴
function secondsForTranslate(x) {
    var info = state.info;
    var count = state.cells.length;
    var view = state.view;
    if (!view || !state.step || !info || !info.interval || count < 2 || x === null) {
        return 0;
    }
    var base = view.clientWidth / 2 - state.itemW / 2;
    var u = Math.max(0, Math.min(count - 1, (base - x) / state.step));
    return u * info.interval;
}

function centerIndex() {
    if (!state.step || state.translate === null || !state.view) {
        return -1;
    }
    var base = state.view.clientWidth / 2 - state.itemW / 2;
    return Math.max(0, Math.min(state.cells.length - 1,
        Math.round((base - state.translate) / state.step)));
}

// 点击位置 → 那一格的时刻。第 i 格中心落在视口 x 处 ⇔
// x = translate + i*step + itemW/2，所以 i 直接用 step 反推；
// 换算回时刻也只乘 interval（和格子自己的时间标签一致）。
function secondsAtX(x) {
    var info = state.info;
    var count = state.cells.length;
    if (!state.view || !state.step || !info || !info.interval || count < 2 ||
            state.translate === null) {
        return 0;
    }
    var u = (x - state.translate - state.itemW / 2) / state.step;
    var index = Math.max(0, Math.min(count - 1, Math.round(u)));
    return index * info.interval;
}

export { bindVideo, layout, translateFor, applyTranslate, secondsForTranslate, centerIndex, secondsAtX };
