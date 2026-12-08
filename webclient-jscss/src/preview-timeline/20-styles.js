/*
 * 样式与元素
 * ------------------------------------------------------------------------
 * addStyles（整段 <style>：面板、格子、刻度、高亮、移动端）+ el 建元素。
 * 原始位置：assets/preview-timeline/sjp-preview-timeline.js L127-L188
 * 导出：addStyles, el
 */

import { STYLE_ID, doc } from './10-constants.js';

// ---------------------------------------------------------------- 样式
function addStyles() {
    if (doc.getElementById(STYLE_ID)) {
        return;
    }
    var css = [
        // 标签按钮：视觉对齐 .videoosd-tab-button，但不用 emby-tab-button
        // 类——那个类会进 emby-tabs 的点击代理，牵出它的索引越界问题。
        // 原生 .emby-button 自带 tap-highlight 透明 + outline:0!important，
        // 这里必须照抄：Android WebView 里点中按钮会先画一层系统高亮（蓝），
        // 浏览器/桌面上看不出，只在客户端上闪一下。
        ".sjpPtlTab{background:none;border:0;box-shadow:none;color:inherit;font:inherit;",
        "font-weight:700;padding:.5em 0;margin:0;cursor:pointer;position:relative;",
        "-webkit-tap-highlight-color:transparent;outline:0!important;",
        "border-radius:100em;flex:0 0 auto;user-select:none;-webkit-user-select:none;",
        "text-decoration:none!important}",
        ".sjpPtlTab::before{content:\" \";position:absolute;top:0;left:-1em;right:-1em;",
        "bottom:0;border-radius:inherit;z-index:-1;background:transparent}",
        // 选中态只加灰底胶囊，字色保持继承——原生标签的 .emby-tab-button-active
        // 被 button-link-color-inherit 覆盖成继承色（白），不是主题的金色。
        // 新版 webclient 有共享选中条（.emby-tabs-selected-background）时，
        // 由脚本自己接管那根条的几何，不再用这个 ::before 胶囊。
        ".sjpPtlTab.sjpPtlActive::before{background:#666}",
        // 有共享选中条时别再画自己的灰底胶囊（两个黑条会叠在一起）。
        // 老 webclient 没有这个元素，仍走上面的 ::before。
        ".emby-tabs-selected-background-parent .sjpPtlTab.sjpPtlActive::before{background:transparent}",

        // 面板：透明底，只做一行缩略图，和「章节」面板同一种质感
        ".sjpPtlPanel{overflow:hidden;min-width:0;background:transparent;position:relative}",
        ".sjpPtlRow{display:flex;align-items:center;height:100%;width:100%;",
        "min-width:0;box-sizing:border-box;padding:.2em 0 .35em}",

        ".sjpPtlView{position:relative;flex:1 1 auto;min-width:0;height:100%;",
        "overflow:hidden;user-select:none;-webkit-user-select:none;",
        "cursor:grab;touch-action:pan-y;-webkit-tap-highlight-color:transparent}",
        ".sjpPtlView.sjpPtlDragging{cursor:grabbing}",
        ".sjpPtlSlider{position:absolute;left:0;top:0;width:0;height:100%;",
        "will-change:transform}",

        // 格子垂直居中交给 CSS（top:50% + translateY(-50%)）：
        // 面板高度是 0 → --videoosd-tabs-height 的过渡动画，JS 在打开瞬间量到的
        // clientHeight 是动画中间值；之前按它算 cell.top，0.4s 后再重排一次，
        // 条带就会「弹一下再回位」。居中与高度解耦后，高度怎么变都不用重排。
        ".sjpPtlCell{position:absolute;left:0;top:50%;",
        "transform:translateY(-50%);display:flex;flex-direction:column;",
        "align-items:stretch;pointer-events:none}",
        ".sjpPtlThumb{width:100%;background-color:#101010;background-repeat:no-repeat;",
        "border-radius:.45em;overflow:hidden;box-shadow:0 0 0 1px rgba(255,255,255,.10);",
        "transition:box-shadow .18s ease,opacity .18s ease;opacity:.84}",
        ".sjpPtlCell.sjpPtlOn .sjpPtlThumb{opacity:1;",
        "box-shadow:0 0 0 2px #d9a86c,0 .2em .7em rgba(0,0,0,.55)}",
        ".sjpPtlTime{display:block;text-align:center;font-size:.9em;line-height:1.5;",
        "color:rgba(255,255,255,.76);white-space:nowrap;overflow:hidden;",
        "text-shadow:0 0 3px rgba(0,0,0,.9);font-variant-numeric:tabular-nums}",
        ".sjpPtlCell.sjpPtlOn .sjpPtlTime{color:#d9a86c}",

        // 带上沿的小条（把手）：向上拖 / 点一下，整行拉成整屏。
        // 触屏要 touch-action:none，否则纵向手势会被浏览器当页面滚动吃掉。
        // 命中区比画出来的那根条宽得多：客户端里手指落在「小条上方一丁点」
        // 就是标签栏的空白处，那里归 document 上的全屏手势管（纵向 = 音量/亮度），
        // 于是表现成「想抓把手，结果在调音量」。把手横向铺到 72%（上限 360px），
        // 还是贴着面板上沿，视觉上仍是一根居中的小横条。
        ".sjpPtlGrip{position:absolute;top:0;left:50%;width:min(72%,360px);height:24px;",
        "transform:translateX(-50%);z-index:5;display:flex;align-items:flex-start;",
        "justify-content:center;cursor:grab;touch-action:none;",
        "-webkit-tap-highlight-color:transparent}",
        ".sjpPtlGripBar{display:block;width:46px;height:4px;margin-top:4px;",
        "border-radius:2px;background:rgba(255,255,255,.42);",
        "box-shadow:0 0 4px rgba(0,0,0,.55);transition:background .15s ease}",
        ".sjpPtlGrip:hover .sjpPtlGripBar{background:rgba(255,255,255,.8)}",
        // 整屏态：把手是小条也是「往下拉能收起」的唯一提示，做大一点、亮一点
        ".sjpPtlGripGrid{height:30px}",
        ".sjpPtlGripGrid .sjpPtlGripBar{width:58px;height:5px;margin-top:8px;",
        "background:rgba(255,255,255,.66)}",

        // 拖动/整屏预览期间，把播放器自己的悬浮控件收掉。
        // 中部那组暂停/快退/快进是 `position:fixed;bottom:max(50% - 1.25em,
        // var(--osd-height))` 贴底的，--osd-height 由客户端 ResizeObserver 实时
        // 写成面板高度：面板一长高，它们就被顶着从屏幕中间一路滑到屏幕顶
        // （用户看到的「顶着局内元素上去」）。而且这层 fixed 盒子整宽、压在手
        // 段之上，边缘一带会截走落在标签栏/把手上的触摸。整屏浏览时它们本来
        // 也用不上，直接收掉，收起后再还回去。
        ".sjpPtlChromeOff .videoOsdBottom-center-controls,",
        ".sjpPtlChromeOff .osdPosterContainer{display:none!important}",

        // 拉起来以后（容器挂 .sjpPtlGrid）：同一批格子就地排成网格。
        // 底色只是压一层，让缩略图在视频上看得清；格子样式一点没换。
        ".sjpPtlGrid{background:rgba(6,6,6,.86);transition:background .2s ease}",
        ".sjpPtlGrid .sjpPtlRow{padding:0}",
        ".sjpPtlGrid .sjpPtlView{overflow-y:auto;overflow-x:hidden;cursor:default;",
        "overscroll-behavior:contain;-webkit-overflow-scrolling:touch;",
        "scrollbar-width:none}",           // 滚动条会挤掉一列宽，藏掉更干净
        ".sjpPtlGrid .sjpPtlView::-webkit-scrollbar{width:0;height:0}",
        ".sjpPtlGrid .sjpPtlCell{pointer-events:auto;cursor:pointer}",
        ".sjpPtlGrid .sjpPtlThumb{opacity:.94}",

        // 顶栏（.skinHeader/.videoOsdHeader 是 position:fixed;top:0;z-index:1 的整宽盒子，
        // 透明、但照样吃触摸）在整屏时要让开：它自己的空白区会盖住面板上沿的把手，
        // 手指落上去命中的是顶栏而不是把手，事件再冒到 document 就成了「调音量」。
        // 只放行顶栏自己的空白，顶栏里的按钮（返回/静音/全屏）仍可点。
        ".sjpPtlChromeOff .skinHeader,.sjpPtlChromeOff .videoOsdHeader{pointer-events:none}",
        ".sjpPtlChromeOff .skinHeader>*,.sjpPtlChromeOff .videoOsdHeader>*{pointer-events:auto}"
    ].join("");
    var style = doc.createElement("style");
    style.id = STYLE_ID;
    style.type = "text/css";
    style.appendChild(doc.createTextNode(css));
    (doc.head || doc.documentElement).appendChild(style);
}

function el(tag, className, text) {
    var node = doc.createElement(tag);
    if (className) {
        node.className = className;
    }
    if (text != null) {
        node.appendChild(doc.createTextNode(text));
    }
    return node;
}

export { addStyles, el };
