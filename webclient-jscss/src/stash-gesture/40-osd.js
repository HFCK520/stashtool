/*
 * OSD 与屏幕浮层
 * ------------------------------------------------------------------------
 * 原生进度条定位、让位判断（OSD 自带控件 / SJP 预览时间轴）、2× 角标与数值提示。
 *
 * 2× 角标原来是打在客户端包里的 `videoosd.html` 片段（assets/playback-multiply.html），
 * 客户端复原后包里不再有它，改成运行期插入一个 fixed 元素 + 自己的样式。
 *
 * 原始位置：emby-client/patches/stashgesture-plugins.js L66-L74, L143-L167, L169-L177,
 *           L203-L238；patches/playback-multiply.html
 * 导出：positionSlider, showNativeOsd, previewPanelOpen, onOsdControl,
 *       setMultiply, showHint
 */

import { global, doc } from './env.js';
import { state, HINT_ID, STYLE_ID, MULTIPLY_ID } from './10-constants.js';

// 原生 OSD 进度条（emby-slider）：0-100 百分比，带 dragging / beginEditing / endEditing
function positionSlider() {
    try {
        var el = doc.querySelector(".videoOsdPositionSlider");
        return el && typeof el.beginEditing === "function" ? el : null;
    } catch (e) {
        return null;
    }
}

// 原生 OSD 底部条：seek 期间要它可见（气泡/进度条才有尺寸）
function showNativeOsd() {
    try {
        if (state.vm && typeof state.vm.currentViewController === "function") {
            var controller = state.vm.currentViewController();
            if (controller && typeof controller.showOsd === "function") {
                controller.showOsd();
                return;
            }
        }
    } catch (e) { /* ignore */ }
    // 兜底：直接让原生底部条可见
    try {
        var bottom = doc.querySelector(".videoOsdBottom");
        if (bottom) bottom.classList.remove("hide", "videoOsdBottom-hidden");
    } catch (e) { /* ignore */ }
}

// SJP 预览时间轴（同由「个性化管理」注入）打开时，整块让位——它是「浏览缩略图」的
// 手势区，抢成 seek 会表现为「在面板条上左右拨还是动进度」。
function previewPanelOpen() {
    try {
        return !!doc.querySelector(".sjpPtlOpen");
    } catch (e) {
        return false;
    }
}

// OSD 自带的进度/音量滑块要自己处理拖动，别被全屏手势抢走
function onOsdControl(target) {
    var el = target;
    while (el && el !== doc.body) {
        if (el.classList) {
            if (el.classList.contains("sliderContainer")) return true;
            // 预览时间轴自身（面板/标签/胶片带）也归它
            if (el.classList.contains("sjpPtlPanel") || el.classList.contains("sjpPtlTab")) return true;
        }
        var tag = (el.tagName || "").toLowerCase();
        if (tag === "input" || tag === "button" || tag === "a") return true;
        el = el.parentNode;
    }
    return false;
}

// ---- 2× 角标（▶▶▶ 流光）----
// 原样式来自 playback-multiply.html，元素位置从「videoosd 视图首个子元素」改成 fixed 置顶居中，
// 不再依赖客户端包里的 DOM 结构。
var MULTIPLY_CSS = [
    "#" + MULTIPLY_ID + "{position:fixed;left:50%;top:6%;transform:translateX(-50%);",
    "z-index:2147483646;pointer-events:none;text-align:center;display:none}",
    "#" + MULTIPLY_ID + ".show{display:block}",
    "#" + MULTIPLY_ID + "::before{content:\"▶▶▶\";background:linear-gradient(90deg,#fff,#fff0,#fff0);",
    "filter:drop-shadow(0 0 3px #000);color:rgba(0,0,0,0);-webkit-background-clip:text;background-clip:text;",
    "-webkit-background-size:200% 200%;background-size:200% 200%;animation:stashGestureFlow 1.2s infinite linear;",
    "padding-top:.3em;font-size:1.6em}",
    "@-webkit-keyframes stashGestureFlow{0%{background-position:0 0}100%{background-position:-400% 0}}",
    "@keyframes stashGestureFlow{0%{background-position:0 0}100%{background-position:-400% 0}}"
].join("");

function ensureStyle() {
    try {
        if (doc.getElementById(STYLE_ID)) return;
        var s = doc.createElement("style");
        s.id = STYLE_ID;
        s.textContent = MULTIPLY_CSS;
        (doc.head || doc.body).appendChild(s);
    } catch (e) { /* ignore */ }
}

function multiplyElement() {
    ensureStyle();
    var el = doc.getElementById(MULTIPLY_ID);
    if (el) return el;
    try {
        el = doc.createElement("div");
        el.id = MULTIPLY_ID;
        (doc.body || doc.documentElement).appendChild(el);
    } catch (e) {
        return null;
    }
    return el;
}

function setMultiply(on) {
    var el = multiplyElement();
    if (!el) {
        showHint(on ? "2×" : "");
        return;
    }
    if (on) el.classList.add("show");
    else el.classList.remove("show");
}

// ---- 数值提示（音量/亮度）----
var hideTimer = null;

function hintElement() {
    var el = doc.getElementById(HINT_ID);
    if (el) return el;
    el = doc.createElement("div");
    el.id = HINT_ID;
    el.style.cssText = [
        "position:fixed", "left:50%", "top:12%", "transform:translateX(-50%)",
        "padding:10px 22px", "border-radius:20px", "background:rgba(0,0,0,.65)",
        "color:#fff", "font-size:22px", "font-family:sans-serif", "z-index:2147483647",
        "pointer-events:none", "opacity:0", "transition:opacity .15s"
    ].join(";");
    doc.body.appendChild(el);
    return el;
}

function showHint(text) {
    try {
        var el = hintElement();
        el.textContent = text;
        el.style.opacity = "1";
        if (hideTimer) clearTimeout(hideTimer);
        hideTimer = setTimeout(function () {
            el.style.opacity = "0";
        }, 900);
    } catch (e) { /* ignore */ }
}

export {
    positionSlider, showNativeOsd, previewPanelOpen, onOsdControl,
    setMultiply, showHint
};
