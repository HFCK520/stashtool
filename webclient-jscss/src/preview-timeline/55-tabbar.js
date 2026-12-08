/*
 * 「预览」标签与面板开关
 * ------------------------------------------------------------------------
 * makeButton / showTabBar / attachTo（把按钮挂进 OSD 标签栏）/ onBeforeTabChange / openTab / closeTab。
 * 原始位置：assets/preview-timeline/sjp-preview-timeline.js L399-L554
 * 导出：makeButton, showTabBar, attachTo, onBeforeTabChange, openTab, closeTab
 */

import { el } from './20-styles.js';
import { BTN_CLASS, BUILD, doc, OPEN_CLASS, PANEL_CLASS, TAB_INDEX, state } from './10-constants.js';
import { exitBrowse, updateHighlight } from './70-browse.js';
import { applyTranslate, layout, translateFor } from './65-geometry.js';
import { positionTicks, probeUrl } from './40-playback.js';
import { startLoop, stopLoop } from './75-loop.js';
import { global } from './env.js';
import { resetExpand } from './58-expand.js';
// 原版 videoosd.js 的标签衔接动画：新面板从侧向 1.5% 处淡入，
// 350ms、cubic-bezier(.1,.9,.2,1)；往前翻从左侧进，往后翻从右侧进。
var TAB_ANIM_SIZE = "1.5%";
var TAB_ANIM_MS = 350;
var TAB_ANIM_EASE = "cubic-bezier(0.1, 0.9, 0.2, 1)";

// 原版 videoosd.js 的 enableTabAnimation：按设备和平台决定标签切换要不要做动画。
// 「预览」也得用同一把尺子，否则原版标签是瞬切、预览却淡入侧移，手感对不上。
function tabAnimationEnabled() {
    try {
        var nav = global.navigator || {};
        var cores = nav.hardwareConcurrency || 4;
        var memory = nav.deviceMemory || 2;
        var platform = (nav.platform || "").toLowerCase();
        var screen = global.screen || {};
        var screenW = screen.width || screen.availWidth || 0;
        var screenH = screen.height || screen.availHeight || 0;
        if (cores < 4 || memory < 2) {
            return false;
        }
        if ((screenW >= 2400 || screenH >= 1400) && cores < 6) {
            return false;
        }
        if (global.appMode === "android" && platform.indexOf("armv7") >= 0) {
            return false;
        }
        return true;
    } catch (e) {
        return true;
    }
}

function animatePanel(panel, fromLeft) {
    if (!panel || typeof panel.animate !== "function") {
        return;
    }
    try {
        panel.animate([
            { opacity: "0", transform: "translate3d(" + (fromLeft ? "-" : "") + TAB_ANIM_SIZE + ", 0, 0)", offset: 0 },
            { opacity: "1", transform: "none", offset: 1 }
        ], { duration: TAB_ANIM_MS, iterations: 1, easing: TAB_ANIM_EASE });
    } catch (e) {
        // 老 WebView 不支持 WAAPI：不做动画，不影响功能
    }
}

// 原版 videoosd 的 beforetabchange 处理器只认它构造时抓死的 tabContainers，
// 我们后插的「预览」面板不在其中。从预览切回原生标签时它可能整段跳过入场
// 动画，所以这里补一次：先让它的处理器跑完，下一帧确认目标面板没在动再补。
function animateTargetPanel(event) {
    if (!tabAnimationEnabled()) {
        return;                          // 原版这台设备就不做标签动画
    }
    var detail = event && event.detail;
    var target = detail ? detail.selectedTabIndex : -1;
    if (target < 0 || !state.containers) {
        return;
    }
    var panels = state.containers.querySelectorAll(".videoosd-tab");
    var panel = panels[target];
    if (!panel || panel === state.panel) {
        return;
    }
    var run = function () {
        var running = false;
        if (typeof panel.getAnimations === "function") {
            var anims = panel.getAnimations();
            for (var i = 0; i < anims.length; i++) {
                if (anims[i].playState === "running") {
                    running = true;
                    break;
                }
            }
        }
        if (!running) {
            // 预览排最右（索引 6），切回任何原生标签都是「往前翻」——原版
            // 的规则是 newIndex < previousIndex 从左侧进。
            animatePanel(panel, true);
        }
    };
    if (typeof global.requestAnimationFrame === "function") {
        global.requestAnimationFrame(run);
    } else {
        run();
    }
}

// 标签选中条：新版 webclient（Android 客户端内嵌的 www）把它做成一根共享元素
// .emby-tabs-selected-background —— 原生按钮选中时它要么靠 position-anchor 锚到
// 按钮，要么由 emby-tabs 写内联 left/width，两种都带 320/420ms 过渡，所以切换
// 标签时黑条是滑过去的。我们的按钮不是 emby-tab-button，接不上它那套定位
// （实测在客户端 WebView 上，只给按钮加 anchor-name 那根条根本不动）。
// 这里的做法是不依赖任何一套：自己接管这根条——
//   1. 先把它的当前视觉位置钉成内联值（border-box、去内外边距，几何完全可控）；
//   2. 下一帧改成目标按钮的外框，位置变化就会走条子自带的过渡，黑条滑过去；
//   3. 切回原生标签时同样先滑到那个原生按钮，等过渡走完再把内联值交还给 webclient。
var BAR_SELECTOR = ".emby-tabs-selected-background";
var BAR_SLIDE_MS = 460;                 // 与 320/420ms 的过渡对齐，留点余量
var barLocked = false;
var barPadPx = 0;                       // 原生胶囊比按钮左右各宽多少（接管时实测）

function selectionBar() {
    return state.slider ? state.slider.querySelector(BAR_SELECTOR) : null;
}

function supportsAnchoring() {
    try {
        return !!(global.CSS && global.CSS.supports &&
            global.CSS.supports("position-anchor", "--emby-tab-button-active"));
    } catch (e) {
        return false;
    }
}

function activeNativeButton() {
    return state.slider ?
        state.slider.querySelector(".emby-tab-button-active") : null;
}

function barPad(btn) {
    if (barPadPx > 0) {
        return barPadPx;
    }
    var fs = 0;                          // 还没量到：按原生的 0.75em 估
    try {
        fs = parseFloat(global.getComputedStyle(btn).fontSize) || 0;
    } catch (e) {
        fs = 0;
    }
    return (fs || 16) * 0.75;
}

// 把条子钉在当前视觉位置：padding/margin 归零 + border-box，
// 之后写 left/width 就是所见即所得，改动才会触发过渡。
function lockBar(bar) {
    if (bar.classList) {
        bar.classList.remove("hide");
    }
    var rect = bar.getBoundingClientRect();
    if (!rect.width || !rect.height) {
        return false;
    }
    // 原生胶囊比按钮宽多少：锚点模式是左右各 0.75em，emby-tabs 的内联兜底
    // 是紧贴按钮（0）。量一下当前选中的原生按钮，接管期间就用同一个外扩，
    // 交还时才不会突然胖一圈或瘦一圈。
    var ref = activeNativeButton();
    if (ref && typeof ref.getBoundingClientRect === "function") {
        var refRect = ref.getBoundingClientRect();
        if (refRect.width > 0 && rect.width > refRect.width) {
            barPadPx = (rect.width - refRect.width) / 2;
        }
    }
    var ref = bar.offsetParent ? bar.offsetParent.getBoundingClientRect() :
        { left: 0, top: 0 };
    bar.style.setProperty("padding", "0", "important");
    bar.style.setProperty("margin", "0", "important");
    bar.style.setProperty("box-sizing", "border-box", "important");
    bar.style.left = (rect.left - ref.left) + "px";
    bar.style.top = (rect.top - ref.top) + "px";
    bar.style.width = rect.width + "px";
    bar.style.height = rect.height + "px";
    void bar.offsetWidth;               // 强制回流：起点先落定
    return true;
}

function moveBarTo(bar, btn) {
    var pad = barPad(btn);
    bar.style.left = (btn.offsetLeft - pad) + "px";
    bar.style.top = btn.offsetTop + "px";
    bar.style.width = (btn.offsetWidth + pad * 2) + "px";
    bar.style.height = btn.offsetHeight + "px";
}

// 把选中条滑到某个按钮（切回原生标签时用；此时条子已经在我们手里）
function slideBarTo(btn) {
    var bar = selectionBar();
    if (!bar || !btn) {
        return false;
    }
    if (!barLocked && !lockBar(bar)) {
        return false;
    }
    barLocked = true;
    moveBarLater(bar, btn);
    return true;
}

// 钉住选中条当前的位置（返回条子）。打开「预览」前必须**先**钉住：
// 一旦摘掉原生按钮的 .emby-tab-button-active，那根条在锚点模式里会立刻失去
// 锚点、塌成 0×0，之后再量位置就晚了。
function lockSelectionBar() {
    var bar = selectionBar();
    if (!bar || !lockBar(bar)) {
        return null;
    }
    barLocked = true;
    return bar;
}

// 条子还没量到（比如从「没有标签打开」的状态直接点预览，它是塌的）：
// 不做滑动，直接摆到按钮上，但要先把几何口径切成 border-box / 无内外边距
function adoptBar(btn) {
    var bar = selectionBar();
    if (!bar || !btn) {
        return false;
    }
    bar.classList.remove("hide");
    bar.style.setProperty("padding", "0", "important");
    bar.style.setProperty("margin", "0", "important");
    bar.style.setProperty("box-sizing", "border-box", "important");
    moveBarTo(bar, btn);
    barLocked = true;
    return true;
}

function moveBarLater(bar, btn) {
    var run = function () {
        if (!bar.parentNode) {
            return;                     // 换页后旧 OSD 的条子已经摘掉
        }
        moveBarTo(bar, btn);
    };
    if (typeof global.requestAnimationFrame === "function") {
        global.requestAnimationFrame(run);
    } else {
        setTimeout(run, 16);
    }
}

// 交还选中条：等过渡走完再清内联几何，否则会从最后写的位置跳回去。
// immediate = 关标签：原生那边没有别的按钮接手，直接清掉（黑条随即收起）。
function releaseBar(immediate) {
    barLocked = false;
    var bar = selectionBar();
    if (!bar) {
        return;
    }
    var done = function () {
        if (!bar.parentNode || bar !== selectionBar()) {
            return;
        }
        if (!immediate && (state.open || barLocked)) {
            return;                     // 期间又打开了预览标签，内联值还要接着用
        }
        bar.style.removeProperty("padding");
        bar.style.removeProperty("margin");
        bar.style.removeProperty("box-sizing");
        bar.style.removeProperty("left");
        bar.style.removeProperty("top");
        bar.style.removeProperty("width");
        bar.style.removeProperty("height");
    };
    if (immediate) {
        done();
    } else {
        setTimeout(function () {
            // 没有锚点定位的客户端：交还后条子只能靠内联几何，得把原生按钮那套
            // （left/width = 按钮本身）写回去，否则会塌成 0 宽直接消失
            if (!supportsAnchoring()) {
                var native = activeNativeButton();
                if (native && bar.parentNode) {
                    bar.style.left = native.offsetLeft + "px";
                    bar.style.top = native.offsetTop + "px";
                    bar.style.width = native.offsetWidth + "px";
                    bar.style.height = native.offsetHeight + "px";
                    bar.style.removeProperty("padding");
                    bar.style.removeProperty("margin");
                    bar.style.removeProperty("box-sizing");
                    return;
                }
            }
            done();
        }, BAR_SLIDE_MS);
    }
}

// 旋转/换尺寸后按钮位置变了：条子已经被我们接管时得跟着重贴
function syncBar() {
    var bar = selectionBar();
    if (bar && barLocked && state.btn) {
        moveBarTo(bar, state.btn);
    }
}

// 临时诊断：把选中条相关的事实塞进一个 404 请求路径里（服务端访问日志能看到），
// 只在打开「预览」时打一发，确认客户端的环境与几何。
// 客户端是 file:// 加载页面，相对路径打不到服务器 → 用 probeUrl 拼绝对地址。
function probe(tag) {
    try {
        var bar = selectionBar();
        var btn = state.btn;
        var bw = bar ? Math.round(bar.getBoundingClientRect().width) : -1;
        var tw = btn ? Math.round(btn.offsetWidth) : -1;
        var tr = "na";
        if (bar) {
            try {
                tr = (global.getComputedStyle(bar).transitionProperty || "none")
                    .replace(/[^a-z]/g, "").slice(0, 12);
            } catch (e) {
                tr = "err";
            }
        }
        var parts = [BUILD, tag, bar ? 1 : 0, supportsAnchoring() ? 1 : 0,
            bw, tw, Math.round(barPadPx), tr];
        var img = new global.Image();
        img.src = probeUrl(parts);
    } catch (e) {
        // 诊断失败不影响功能
    }
}

// 切回原生标签时用它找到那个按钮（emby-tabs 的 data-index 是 0..5）
function nativeButtonAt(index) {
    if (!state.slider || index < 0) {
        return null;
    }
    return state.slider.querySelector(
        ".emby-tab-button[data-index='" + index + "']");
}

function makeButton() {
    var btn = el("button", "fieldItems-item " + BTN_CLASS + " hide", "预览");
    btn.type = "button";
    btn.title = "预览时间轴";
    btn.setAttribute("aria-label", "预览时间轴");
    btn.setAttribute("data-sjp-ptl", "1");
    btn.addEventListener("click", function (event) {
        event.preventDefault();
        event.stopPropagation();
        if (state.open) {
            closeTab();
        } else {
            openTab();
        }
    });
    return btn;
}

// 预览面板在屏上时，OSD 底栏内部的手势一律不再冒泡到 document。
// 客户端（emby-client/stashgesture）在 document 上收 touchstart/touchmove：
// 横滑 = 全屏 seek，纵向滑 = 左半屏亮度 / 右半屏音量。条带和把手各自已经
// 截住自己那份，但标签栏「预览」两边的空白、面板上沿那一条、OSD 的内边距
// 都是「看得见、却没人接」的地方 —— 手指落偏一点就变成调音量/亮度，
// 表现成「抓着把手一拖，屏幕上却跳出音量」。这里在 OSD 这一层统一截住：
// 冒泡阶段执行，目标元素自己的处理器（切标签、点格子、下拉收起）已经跑完，
// 不影响它们。
var TOUCH_EVENTS = ["touchstart", "touchmove", "touchend", "touchcancel"];

function swallowTouch(event) {
    if (state.open) {
        event.stopPropagation();
    }
}

function bindOsdTouch(osd) {
    if (!osd || state.boundOsdNode === osd) {
        return;
    }
    if (state.boundOsdNode && state.boundOsdHandler) {
        for (var i = 0; i < TOUCH_EVENTS.length; i++) {
            state.boundOsdNode.removeEventListener(
                TOUCH_EVENTS[i], state.boundOsdHandler, { passive: true });
        }
    }
    for (var j = 0; j < TOUCH_EVENTS.length; j++) {
        osd.addEventListener(TOUCH_EVENTS[j], swallowTouch, { passive: true });
    }
    state.boundOsdNode = osd;
    state.boundOsdHandler = swallowTouch;
}

// 标签栏上「有没有别的可见标签」决定整条 OSD 标签栏露不露；我们只在
// 自己可用时把它拉出来，不负责隐藏（隐藏交给客户端自己的逻辑）。
function showTabBar() {
    var slider = state.slider;
    if (!slider) {
        return;
    }
    var bar = slider.parentNode;
    if (bar && bar.classList) {
        bar.classList.remove("hide");
    }
}

// 快照里没有 state 占位：这里补 OSD 自己收起的监听。
// Emby 的 videoosd 在 OSD 完全隐藏后会在 view 上派发 video-osd-hide（bubbles），
// 事件也走 document。点视频、点面板外空白、遥控返回都会走到这里：我们得把
// 标签一起收掉——只让 OSD 隐藏、自己还记着「开着 + 整屏」，再点「预览」时
// 容器上还挂着整屏内联高度和网格类，整块面板就错乱了。
var osdHideBound = false;

function onOsdHideEvent() {
    if (state.open || state.closing) {
        closeTab(true);
    }
}

function bindOsdHide() {
    if (osdHideBound) {
        return;
    }
    osdHideBound = true;
    doc.addEventListener("video-osd-hide", onOsdHideEvent, true);
}

function attachTo(osd) {
    var slider = osd.querySelector(".videoosd-tabsslider");
    var containers = osd.querySelector(".videoosd-tabcontainers");
    if (!slider || !containers) {
        return false;
    }
    state.osd = osd;
    state.slider = slider;
    state.containers = containers;
    state.tabs = osd.querySelector(".videoOsdBottom-tabs");
    bindOsdTouch(osd);
    bindOsdHide();

    var btn = slider.querySelector("[data-sjp-ptl='1']");
    if (!btn) {
        btn = makeButton();
        slider.appendChild(btn);
    }
    var panel = containers.querySelector("[data-sjp-ptl='1']");
    if (!panel) {
        panel = el("div", "videoosd-tab " + PANEL_CLASS + " flex flex-direction-row flex-grow");
        panel.setAttribute("data-sjp-ptl", "1");
        panel.style.minWidth = "0";
        containers.appendChild(panel);
    }
    state.btn = btn;
    state.panel = panel;

    if (state.tabs && state.boundTabs !== state.tabs) {
        if (state.boundTabs && state.boundHandler) {
            state.boundTabs.removeEventListener("beforetabchange", state.boundHandler);
        }
        state.tabs.addEventListener("beforetabchange", onBeforeTabChange);
        state.boundTabs = state.tabs;
        state.boundHandler = onBeforeTabChange;
    }
    if (state.containers && state.boundContainers !== state.containers) {
        if (state.boundContainers && state.boundContainersHandler) {
            state.boundContainers.removeEventListener(
                "transitionend", state.boundContainersHandler);
        }
        state.containers.addEventListener("transitionend", onContainersTransitionEnd);
        state.boundContainers = state.containers;
        state.boundContainersHandler = onContainersTransitionEnd;
    }
    return true;
}

// ---------------------------------------------------------------- 收标签
// 原版 videoosd.js 收起标签的顺序：先给容器加 videoosd-tabcontainers-hidden
// （height:0，.4s ease-out），面板仍带 videoosd-activetab，跟着容器一起被裁掉；
// 过渡结束（onTabTransitionEnd）才 hide 容器、摘面板的 activetab、去掉
// videoosd-bottom-with-opentab。之前这里立刻摘 activetab + 立刻去 with-opentab，
// 面板「啪」一下消失，只剩空容器在收高度，和原版手感不一样。
var TAB_CLOSE_MS = 460;                 // .4s 过渡 + 余量（不派发 transitionend 时兜底）

function cancelClose() {
    if (state.closeTimer) {
        clearTimeout(state.closeTimer);
        state.closeTimer = null;
    }
    state.closing = false;
}

function finishClose() {
    if (!state.closing || state.open) {
        return;                          // 收起途中又被点开：收尾作废
    }
    state.closing = false;
    if (state.closeTimer) {
        clearTimeout(state.closeTimer);
        state.closeTimer = null;
    }
    if (state.panel) {
        state.panel.classList.remove("videoosd-activetab");
    }
    if (state.containers) {
        state.containers.classList.add("hide");
    }
    if (state.osd) {
        state.osd.classList.remove("videoosd-bottom-with-opentab");
    }
}

// 面板里格子/缩略图的过渡也会冒泡到容器上，这里只认容器自己的高度过渡
function onContainersTransitionEnd(event) {
    if (!state.closing || !state.containers) {
        return;
    }
    if (event) {
        if (event.target !== state.containers) {
            return;
        }
        if (event.propertyName && event.propertyName !== "height") {
            return;
        }
    }
    if (!state.containers.classList.contains("videoosd-tabcontainers-hidden")) {
        return;
    }
    finishClose();
}

// 别的标签被点开时，撤掉我们的开关状态（尺寸/隐藏交给客户端处理）
function onBeforeTabChange(event) {
    var index = event && event.detail ? event.detail.selectedTabIndex : -1;
    if (index === TAB_INDEX) {
        return;
    }
    // 预览没开、也不在收起过程中：原生标签自己玩，不碰
    if (!state.open && !state.closing) {
        return;
    }
    var wasOpen = state.open;
    state.open = false;
    // 整屏网格的内联高度/类必须一起清掉：只摘 activetab 的话，容器还留着
    // height=<整屏>、.sjpPtlGrid 和铺满的左右外边距，原生面板打开时会顶着
    // 整屏高度出现，下次点「预览」也是一个错乱的面板。
    resetExpand();
    if (index >= 0) {
        // 点的是原生标签：收起流程作废，面板交给原版重新展开
        cancelClose();
        if (state.panel) {
            // 立刻摘掉，否则原版给新面板加 activetab 时两边会同时 display
            state.panel.classList.remove("videoosd-activetab");
        }
    }
    if (state.btn) {
        state.btn.classList.remove("sjpPtlActive");
    }
    if (state.containers) {
        state.containers.classList.remove(OPEN_CLASS);
    }
    if (index === -1) {
        // 整条标签栏收起：没有别的按钮接手选中条，直接交还（黑条收起）。
        // 面板跟着容器高度一起收（原版由它自己的 transitionend 收尾）。
        releaseBar(true);
        if (state.containers && !state.closing) {
            state.closing = true;
            state.containers.classList.add("videoosd-tabcontainers-hidden");
            if (state.closeTimer) {
                clearTimeout(state.closeTimer);
            }
            state.closeTimer = setTimeout(function () {
                state.closeTimer = null;
                finishClose();
            }, TAB_CLOSE_MS);
        }
    } else if (wasOpen) {
        // 点的是原生标签：先让选中条滑到那个按钮上（条子还在我们手里，
        // 原生那边只会加选中类，锚点/内联值都要等我们交还后才生效），
        // 过渡走完再把内联几何交还，位置不变、不会跳。
        if (nativeButtonAt(index)) {
            slideBarTo(nativeButtonAt(index));
        }
        releaseBar(false);
        // 原版入场动画可能因为 previousIndex 是我们占的 6 而跳过，
        // 这里补上（它已经动了就不重复）
        animateTargetPanel(event);
    }
}

function openTab() {
    if (!state.panel || !state.containers || !state.osd) {
        return;
    }
    // 收起途中又被点开：接着展开，作废还没走完的收尾
    cancelClose();
    // 上一次如果不是走 closeTab 收的（OSD 被外面的点击关掉之类），容器上可能
    // 还留着整屏的内联高度/网格类：先还原成条带态，再从 0 高度展开。
    resetExpand();
    // 原版只在「从一个已打开的标签切过来」时才做 350ms 淡入侧移
    // （previousIndex 为空 = 从全收起状态打开，只有容器高度展开，没有面板动画）。
    var prevIndex = -1;
    if (state.slider) {
        var prevBtn = state.slider.querySelector(".emby-tab-button-active");
        if (prevBtn) {
            prevIndex = parseInt(prevBtn.getAttribute("data-index"), 10);
        }
    }
    // 先钉住选中条当前位置：下一步要摘掉原生按钮的选中态，
    // 锚点模式下那根条会立刻失去锚点塌掉，再量就量不到原位了。
    var bar = lockSelectionBar();
    var panels = state.containers.querySelectorAll(".videoosd-tab");
    for (var i = 0; i < panels.length; i++) {
        if (panels[i] !== state.panel) {
            panels[i].classList.remove("videoosd-activetab");
        }
    }
    // 清掉原生按钮的选中态：否则再点同一个标签会被 emby-tabs 当成
    // 「点了当前标签」→ 发 activetabclick → OSD 把整条面板收掉。
    if (state.slider) {
        var activeButtons = state.slider.querySelectorAll(".emby-tab-button-active");
        for (var j = 0; j < activeButtons.length; j++) {
            activeButtons[j].classList.remove("emby-tab-button-active");
        }
    }
    state.containers.classList.add(OPEN_CLASS);
    state.containers.classList.remove("hide");
    // 强制回流：高度从 0 过渡到 --videoosd-tabs-height 才会走动画
    void state.containers.offsetWidth;
    state.containers.classList.remove("videoosd-tabcontainers-hidden");
    state.osd.classList.add("videoosd-bottom-with-opentab");
    state.panel.classList.add("videoosd-activetab");
    state.btn.classList.add("sjpPtlActive");
    // 接管共享选中条：从原标签的位置滑到「预览」按钮上
    if (bar) {
        moveBarLater(bar, state.btn);
    } else {
        adoptBar(state.btn);
    }
    probe("open");
    // 面板入场：原版只在从别的标签切过来时做（索引 5「指南」不参与），预览排
    // 最右，永远是「往后翻」→ 从右侧进。
    if (prevIndex >= 0 && prevIndex !== 5 && tabAnimationEnabled()) {
        animatePanel(state.panel, TAB_INDEX < prevIndex);
    }
    // 让 OSD 的自动隐藏逻辑当成「有标签开着」（它会因此保持显示）
    if (state.tabs) {
        state.tabs.selectedTabIndex = TAB_INDEX;
    }
    state.open = true;
    exitBrowse();
    layout();
    state.shown = state.lastSeconds > 0 ? state.lastSeconds : positionTicks() / 10000000;
    state.play = state.shown;
    applyTranslate(translateFor(state.shown));
    updateHighlight(state.play);
    startLoop();
}

// immediate = 换片/销毁时用：内容马上要清掉，不演收起过渡
function closeTab(immediate) {
    if (!state.open && !state.closing) {
        return;
    }
    state.open = false;
    stopLoop();
    exitBrowse();
    resetExpand();                      // 标签一收：整屏网格立刻还原成条带
    state.settle = null;
    state.seekHold = null;
    if (state.btn) {
        state.btn.classList.remove("sjpPtlActive");
    }
    // 原版点当前标签时，选中条立刻失去锚点（这里内联几何还回去，走条子
    // 自带的 left/width 过渡收掉）
    releaseBar(true);
    if (state.containers) {
        state.containers.classList.remove(OPEN_CLASS);
    }
    if (immediate) {
        cancelClose();
        if (state.panel) {
            state.panel.classList.remove("videoosd-activetab");
        }
        if (state.containers) {
            state.containers.classList.add("videoosd-tabcontainers-hidden");
            state.containers.classList.add("hide");
        }
        if (state.osd) {
            state.osd.classList.remove("videoosd-bottom-with-opentab");
        }
    } else if (state.containers) {
        // 原版收起顺序：先收高度（.4s ease-out），过渡走完再 hide + 摘面板；
        // Emby 自己的 onTabTransitionEnd 也会在这时做同样的收尾，重复无害。
        state.closing = true;
        state.containers.classList.add("videoosd-tabcontainers-hidden");
        if (state.closeTimer) {
            clearTimeout(state.closeTimer);
        }
        state.closeTimer = setTimeout(function () {
            state.closeTimer = null;
            finishClose();
        }, TAB_CLOSE_MS);
    }
    if (state.tabs && state.tabs.selectedTabIndex === TAB_INDEX) {
        state.tabs.selectedTabIndex = -1;
    }
}

export { makeButton, showTabBar, attachTo, onBeforeTabChange, openTab, closeTab, syncBar };
