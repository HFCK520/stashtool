/*
 * 预览带向上拉成整屏（手感参考 Stash 场景页的 Sprite Tab，样式沿用 SJP）
 * ------------------------------------------------------------------------
 * 不是另开面板：把「预览」这一行**本身**拉起来。
 *   · 面板上沿正中一根小条（把手）：向上拖，容器高度跟着手指长；
 *   · 点一下把手什么都不做（早先点一下就整屏，太容易误触）；
 *   · 拉过一小段（MORPH_AT）后，当前这一行**就地**排成网格：先量出可见格子
 *     的屏幕位置，换完布局再 FLIP 补回原位 —— 格子是滑到各自列上的，不是
 *     整块面板「啪」一下换掉；后面那些格子随着容器长高一行行露出来；
 *   · 松手超过 35% 就长到整屏（视口高度减标签栏），否则缩回原来的条带；
 *   · 整屏后进度按 interval 一格一格跳，容器整体往下滚到当前那格；
 *   · 收起：把手向下拖 / 整屏内容滚到顶时往下拉 / Esc / 关标签。
 *
 * 结构上只动三样：containers 的高度、view 的滚动、格子的定位。
 * 格子垂直居中一律用 CSS 的 top:50% + translateY(-50%)：网格态写
 * top = rowTop + cellH/2 而不是改 transform，两个状态的基准变换一致，
 * 位置动画（left/top/width）才会首尾严丝合缝。
 */

import { global } from './env.js';
import { BUILD, BROWSE_HOLD_MS, doc, state, TEXT_H } from './10-constants.js';
import { el } from './20-styles.js';
import { centerIndex, layout } from './65-geometry.js';
import { seekSeconds } from './70-browse.js';
import { probeUrl } from './40-playback.js';

var GRIP_CLASS = "sjpPtlGrip";
var GRID_CLASS = "sjpPtlGrid";          // 挂在面板/容器上：网格态
var DRAG_CLASS = "sjpPtlExpanding";     // 拖动中：关掉高度过渡
var CHROME_CLASS = "sjpPtlChromeOff";   // 挂在 OSD 上：收起播放器自己的悬浮控件

var TARGET_CELL_W = 200;                // 一格多宽 → 决定列数
var MIN_COLS = 3;
var MAX_COLS = 8;
var GRID_GAP = 8;                       // 列间距
var GRID_ROW_GAP = 12;                  // 行间距（含图下时刻行留白）
var GRID_TOP_PAD = 22;                  // 顶部让开把手（小条压在第一行会挡描边）
var GRID_SIDE_PAD = 8;                  // 左右留一点边，别贴屏幕边
var BLEED = "sjpPtlBleed";              // 挂在容器上：整屏时左右铺满（见 bleedFull）
var ANIM_MS = 240;                      // 容器高度过渡
var MORPH_MS = 300;                     // 条带→网格的位置过渡
var COLLAPSE_MS = 320;                  // 网格→条带（收回）的位置过渡
var FADE_MS = 170;                      // 网格底色的淡入/淡出
var MORPH_AT = 0.08;                    // 拉过整屏行程的 8% 才开始变网格
var TAP_SLOP = 6;                       // 位移小于它算「点了一下」
var OPEN_RATIO = 0.35;                  // 条带 → 整屏：拉过这个比例松手就长满
// 整屏 → 条带：往下拖一点点就收。以前和开门同一个 35% 阈值，等于要往下
// 拖掉半个多屏幕才算「拖回去」，中途松手一律弹回整屏 —— 手感就是「拉不回来」。
var CLOSE_RATIO = 0.15;
var FLICK_PX = 24;                      // 快速一甩：位移过这点就按甩的方向收/开
var FLICK_PX_PER_MS = 0.6;
var PULL_SLOP = 8;                      // 整屏内容区向下拉：先走这点位移再接管
var STRIP_H_FALLBACK = 154;             // 量不到容器高度时的兜底（Emby 默认面板高）

var expanded = false;                   // 已经长到整屏（跟播）
var gridMode = false;                   // 格子按网格排（拖动中也是）
var stripH = 0;                         // 收起态容器高度
var fullH = 0;                          // 整屏高度
var drag = null;                        // 把手拖动
var pull = null;                        // 整屏内容区的下拉收起
var collapseTimer = null;
var placedRows = null;                  // 懒排：哪些行已经写过网格定位（Uint8Array）
var gridGeo = { cols: 0, cellW: 0, cellH: 0, thumbH: 0, rowH: 0, rows: 0 };
var scrollTarget = 0;
var selfScrollUntil = 0;                // 自己调 scrollTo 的窗口：这期间的 scroll 事件不算用户翻墙
var followOff = false;                  // 用户自己滑过墙：别再跟播把墙拽回去
var lastIndex = -1;
var probeArmed = false;   // 整屏后的一次性命中诊断是否已挂上

function viewportH() {
    return Math.max(1, global.innerHeight ||
        (doc.documentElement && doc.documentElement.clientHeight) || 800);
}

// 标签栏（信息/章节/…那一排）自己占的高度：整屏 = 视口减它，面板才能顶到屏幕顶
function tabRowH() {
    var tabs = state.tabs;
    if (tabs && tabs.getBoundingClientRect) {
        var h = tabs.getBoundingClientRect().height;
        if (h > 0) {
            return h;
        }
    }
    return 0;
}

function fullHeight() {
    var c = state.containers;
    // 整屏 = 面板底边到视口顶的距离（.videoOsdBottom 是 fixed bottom:0，面板
    // 底边位置固定）。减掉标签栏：标签栏在面板上方，留着它才能在整屏态下
    // 继续切「信息/章节」。不减去这一截，面板会顶到屏幕外，把手上沿一起没了。
    if (c && c.getBoundingClientRect) {
        var r = c.getBoundingClientRect();
        if (r.bottom > 120) {
            return Math.max(120, Math.round(r.bottom) - tabRowH());
        }
    }
    return Math.max(120, viewportH() - tabRowH());
}

function captureStripHeight() {
    var c = state.containers;
    // 已经有内联高度（正在长 / 已整屏）：当前高度不是「收起高度」，别覆盖
    if (c && c.style && c.style.height) {
        return stripH;
    }
    var h = 0;
    if (c && c.getBoundingClientRect) {
        h = c.getBoundingClientRect().height || 0;
    }
    if (h > 0) {
        stripH = Math.round(h);
    } else if (!stripH) {
        stripH = STRIP_H_FALLBACK;
    }
    return stripH;
}

function setHeight(px) {
    var c = state.containers;
    if (!c) {
        return;
    }
    c.style.height = Math.max(0, Math.round(px)) + "px";
}

function viewportW() {
    return Math.max(1, global.innerWidth ||
        (doc.documentElement && doc.documentElement.clientWidth) || 800);
}

// 面板在 OSD 里是内缩的：`.videoOsdBottom` 带左右内边距（2vw / safe-area），
// 客户端还可能再套一层。整屏看墙时两边就露出两条视频，点上去还会被 OSD
// 当成「点在面板外面」——收起标签，接着再点预览时整屏状态已经对不上了。
// 整屏态按实测的内缩把容器左右拉出去铺满，收回时把内联值摘干净。
// 只在视口宽度变过时重新量（每次 layout 都摘了重量会白闪一下）。
var bleedW = 0;

function bleedFull(on) {
    var c = state.containers;
    if (!c || !c.style) {
        return;
    }
    if (!on) {
        c.classList.remove(BLEED);
        c.style.removeProperty("margin-left");
        c.style.removeProperty("margin-right");
        c.style.removeProperty("flex-basis");
        c.style.removeProperty("width");
        bleedW = 0;
        return;
    }
    var vw = viewportW();
    if (bleedW === vw) {
        return;                          // 已经按这个宽度铺过了
    }
    // 先摘掉上一次的内联值再量：留着的话量到的就是已经铺满的宽度，永远差 0
    c.style.removeProperty("margin-left");
    c.style.removeProperty("margin-right");
    c.style.removeProperty("flex-basis");
    c.style.removeProperty("width");
    bleedW = vw;
    if (!c.getBoundingClientRect) {
        return;
    }
    var r = c.getBoundingClientRect();
    if (!r.width) {
        bleedW = 0;                      // 量不到（jsdom / 面板还没显示）：不动
        return;
    }
    var left = Math.max(0, Math.round(r.left));
    var right = Math.max(0, Math.round(vw - r.right));
    if (!left && !right) {
        return;                          // 本来就贴边：不用动
    }
    // 父级是 `flex-direction:row; flex-wrap:wrap` 的 .videoOsdBottom-maincontrols，
    // 容器带 `flex-basis:100%`：主轴尺寸由 flex-basis 决定，光写 width 完全没反应
    // （实测内联 width 被无视）。基值 = 原宽 + 两侧内缩，再配负外边距，右边缘才
    // 真的落到视口边；取整往下收 1px，避免行宽差一丁点被 wrap 到下一行。
    var span = Math.floor(r.width) + left + right;
    c.style.flexBasis = span + "px";
    c.style.width = span + "px";
    c.style.marginLeft = -left + "px";
    c.style.marginRight = -right + "px";
    c.classList.add(BLEED);
}

function stopTouch(event) {
    event.stopPropagation();
}

// 整屏/拖动期间收起播放器自己的悬浮控件（中部暂停/快退/快进那一层）。
// 它们按 --osd-height 贴底，面板一长高就被顶着往上滑；整屏浏览时也用不上。
// 同一个类也挂到 <html> 上：顶栏 .skinHeader 是 .videoOsdBottom 的兄弟节点
// （position:fixed;top:0 的整宽盒子），只挂在 OSD 上选不到它。
function chromeOff(on) {
    var osd = state.osd;
    var root = doc.documentElement;
    if (osd && osd.classList) {
        if (on) {
            osd.classList.add(CHROME_CLASS);
        } else {
            osd.classList.remove(CHROME_CLASS);
        }
    }
    if (root && root.classList) {
        if (on) {
            root.classList.add(CHROME_CLASS);
        } else {
            root.classList.remove(CHROME_CLASS);
        }
    }
}

// ---------------------------------------------------------------- 把手
// 挂面板上（不是 view 里）：整屏后 view 要能滚，把手不能被滚走
function mountGrip(panel) {
    if (!panel) {
        return null;
    }
    var grip = panel.querySelector("." + GRIP_CLASS);
    if (grip) {
        return grip;
    }
    grip = el("div", GRIP_CLASS);
    grip.setAttribute("role", "button");
    grip.setAttribute("aria-label", "向上拖动：整屏看缩略图");
    grip.title = "向上拖动：整屏看缩略图";
    grip.appendChild(el("span", "sjpPtlGripBar"));
    grip.addEventListener("pointerdown", onGripDown);
    grip.addEventListener("touchstart", stopTouch, { passive: true });
    grip.addEventListener("touchmove", stopTouch, { passive: true });
    panel.appendChild(grip);
    return grip;
}

function syncGrip() {
    var grip = state.panel && state.panel.querySelector ?
        state.panel.querySelector("." + GRIP_CLASS) : null;
    if (!grip) {
        return;
    }
    var grid = expanded || gridMode;
    if (grip.classList) {
        if (grid) {
            grip.classList.add("sjpPtlGripGrid");
        } else {
            grip.classList.remove("sjpPtlGripGrid");
        }
    }
    var text = grid ? "向下拖动：收起预览墙" : "向上拖动：整屏看缩略图";
    grip.title = text;
    grip.setAttribute("aria-label", text);
}

// 指针监听挂在 document 上：客户端 WebView 里 setPointerCapture 不一定生效，
// 挂在 20px 的小条上时手指一动就离开它，pointermove 直接断供 —— 表现就是
// 「拉得起来、收不回去」。
function dragListen(on) {
    var fn = on ? "addEventListener" : "removeEventListener";
    doc[fn]("pointermove", onGripMove, true);
    doc[fn]("pointerup", onGripUp, true);
    doc[fn]("pointercancel", onGripUp, true);
}

function onGripDown(event) {
    if (event.pointerType === "mouse" && event.button !== 0) {
        return;
    }
    if (!state.info || !state.cells.length || !state.containers) {
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    captureStripHeight();
    fullH = fullHeight();
    var from = expanded ? fullH : stripH;
    drag = {
        id: event.pointerId,
        y0: event.clientY,
        x0: event.clientX,
        moved: false,
        from: from,
        height: from,
        closing: expanded,
        morphed: gridMode,
        // 甩动判定：上一次采样点 + 时间
        lastY: event.clientY,
        lastT: Date.now(),
        velocity: 0
    };
    // 面板一开始长高，就先把播放器自己的悬浮控件（中部暂停/快退/快进）收掉，
    // 否则它们会被 --osd-height 顶着从屏幕中间一路滑到顶部。
    chromeOff(true);
    // 先只是把高度冻住（拖起来才动），别在按下这一瞬间换布局
    var c = state.containers;
    c.classList.add(DRAG_CLASS);
    c.style.transition = "none";
    setHeight(from);
    dragListen(true);
}

function onGripMove(event) {
    if (!drag) {
        return;
    }
    if (drag.id !== undefined && event.pointerId !== undefined &&
            event.pointerId !== drag.id) {
        return;
    }
    var dy = event.clientY - drag.y0;
    if (!drag.moved) {
        if (Math.abs(dy) < TAP_SLOP) {
            return;
        }
        drag.moved = true;
    }
    // 甩动速度（px/ms，向下为正）：松手时用它把「快速一甩」当成明确的收/开
    var now = Date.now();
    var dt = now - drag.lastT;
    if (dt > 0) {
        var v = (event.clientY - drag.lastY) / dt;
        drag.velocity = drag.velocity * 0.3 + v * 0.7;
        drag.lastY = event.clientY;
        drag.lastT = now;
    }
    // 往上拉够一小段：条带就地变成网格（带位置过渡），后面继续拉就露更多行
    if (!drag.closing && !drag.morphed) {
        var need = Math.max(18, (fullH - stripH) * MORPH_AT);
        if (dy < 0 && -dy >= need) {
            drag.morphed = true;
            morphToGrid();
        }
    }
    var h = Math.max(stripH, Math.min(fullH, drag.from - dy));
    drag.height = h;
    setHeight(h);
    if (event.cancelable) {
        event.preventDefault();
    }
}

function onGripUp(event) {
    if (!drag) {
        return;
    }
    var d = drag;
    drag = null;
    dragListen(false);
    var h = d.height;
    var dy = 0;
    if (event && typeof event.clientY === "number" && d.moved) {
        // 松手点就是最终位置：别用上一次 move 的高度（手指最后一跳会被漏掉）
        dy = event.clientY - d.y0;
        h = Math.max(stripH, Math.min(fullH, d.from - dy));
    }
    if (!d.moved) {
        abortDrag();                   // 点一下：什么都不做
        return;
    }
    settleDrag(d, h, dy);
}

// 松手后的去留：把手拖 / 顶带拖 共用这段判定
function settleDrag(d, h, dy) {
    // 甩：向下快速一甩 = 收起，向上快速一甩 = 整屏；位移太小不算。
    // 手指停住再松手（>120ms 没有新的 move）就不当甩：速度是上一段的，
    // 不能代表松手那一刻。
    var fresh = (Date.now() - d.lastT) < 120;
    var flick = fresh && Math.abs(dy) >= FLICK_PX &&
        Math.abs(d.velocity) >= FLICK_PX_PER_MS;
    if (d.closing) {
        // 从整屏往下拖：拖过一小段、或者向下甩一下，就收回去
        if (flick && dy > 0) {
            collapse(false);
            return;
        }
        // 往下拖：行程（不是剩余高度）超过阈值就收。
        // 旧写法拿 h 跟「条带 + 35%」比，等于要把面板拖掉 65% 才算收，
        // 中途松手一律弹回整屏 —— 这才是「拉不回去」的真正原因。
        // 阈值按行程比例算，但给一个 36px 的下限：横屏时条带和整屏只差
        // 一百来像素，纯比例会让「碰一下」就收。
        if (h <= fullH - Math.max(36, (fullH - stripH) * CLOSE_RATIO)) {
            collapse(false);
        } else {
            expand();
        }
        return;
    }
    if (flick && dy < 0) {
        expand();
        return;
    }
    if (h >= stripH + (fullH - stripH) * OPEN_RATIO) {
        expand();
    } else {
        collapse(false);
    }
}

// 拖动被打断（点一下 / 取消）：把内联高度和过渡还回去
function abortDrag() {
    var c = state.containers;
    if (!c) {
        return;
    }
    c.classList.remove(DRAG_CLASS);
    if (expanded) {
        c.style.transition = "height " + ANIM_MS + "ms cubic-bezier(.2,.9,.2,1)";
        c.style.height = Math.round(fullH) + "px";
    } else {
        c.style.removeProperty("transition");
        c.style.removeProperty("height");
        if (gridMode) {
            leaveGrid();
        }
        chromeOff(false);              // 没长起来：悬浮控件还回去
    }
    syncGrip();
}

// ---------------------------------------------------------------- 网格布局
function enterGrid(index) {
    if (!state.containers) {
        return;
    }
    gridMode = true;
    lastIndex = -1;
    followOff = false;                  // 新拉开的一次：重新跟播
    cancelFollowResume();
    state.containers.classList.add(GRID_CLASS);
    bleedFull(true);                    // 整屏：左右铺满，别露两条视频
    layoutExpanded();
    if (index >= 0) {
        scrollToIndex(index, true);
    }
    syncGrip();
}

function leaveGrid() {
    gridMode = false;
    lastIndex = -1;
    placedRows = null;
    gridGeo = { cols: 0, cellW: 0, cellH: 0, thumbH: 0, rowH: 0, rows: 0 };
    scrollTarget = 0;
    followOff = false;
    selfScrollUntil = 0;
    lastScrollDist = Infinity;
    cancelFollowResume();
    bleedFull(false);                   // 先摘掉铺满的内联几何，条带按原宽度重排
    if (state.containers) {
        state.containers.classList.remove(GRID_CLASS);
    }
    if (state.sliderEl) {
        state.sliderEl.style.transform = "";
        state.sliderEl.style.width = "";
        state.sliderEl.style.height = "";
    }
    if (state.view) {
        state.view.style.overflowY = "";
        state.view.style.overflowX = "";
        state.view.scrollTop = 0;
    }
    for (var i = 0; i < state.cells.length; i++) {
        var cell = state.cells[i];
        cell.style.top = "";                 // 回到 CSS 的 top:50% + translateY(-50%)
        cell.style.transform = "";
    }
    if (state.info && state.view) {
        layout();                            // 条带几何 + 按播放位置贴回去
    }
}

function layoutExpanded() {
    var info = state.info;
    var view = state.view;
    if (!info || !view || !state.cells.length) {
        return;
    }
    bleedFull(true);                    // 视口宽度变了（转屏/拖窗）跟着重新铺满
    var w = view.clientWidth ||
        (doc.documentElement && doc.documentElement.clientWidth) ||
        global.innerWidth || 0;
    if (!w) {
        return;
    }
    var innerW = Math.max(1, w - GRID_SIDE_PAD * 2);
    var cols = Math.max(MIN_COLS, Math.min(MAX_COLS,
        Math.round(innerW / TARGET_CELL_W)));
    var cellW = Math.max(1, Math.floor((innerW - GRID_GAP * (cols - 1)) / cols));
    var scale = cellW / info.cw;
    var thumbH = Math.max(1, Math.round(info.ch * scale));
    var cellH = thumbH + TEXT_H;
    var rowH = cellH + GRID_ROW_GAP;
    var rows = Math.ceil(state.cells.length / cols);

    gridGeo = {
        cols: cols, cellW: cellW, cellH: cellH, thumbH: thumbH, rowH: rowH, rows: rows,
        bgW: Math.round(info.cols * info.cw * scale),
        bgH: Math.round(info.rows * info.ch * scale)
    };
    state.lastHostWidth = w;            // 别让 tick 每 700ms 因为「宽度好像变了」再排一次

    if (state.sliderEl) {
        state.sliderEl.style.transform = "none";
        state.sliderEl.style.width = "100%";
        state.sliderEl.style.height = (rows * rowH + GRID_TOP_PAD) + "px";
    }
    view.style.overflowY = "auto";
    view.style.overflowX = "hidden";
    // 列宽/行高变了，全部格子都要重排一轮；真正写样式还是只写视口附近那几行
    placedRows = new Uint8Array(rows);
    layoutBand();
    // 转屏/拖窗后整屏高度也要跟着视口重算：只重排列数的话，面板会有一截
    // 跑到屏幕外（把手和最后一行都够不着）
    if (expanded) {
        fullH = fullHeight();
        setHeight(fullH);
    }
    if (lastIndex >= 0) {
        scrollToIndex(lastIndex, true);
    }
}

// 只给「滚动位置附近」这几行写定位。长片（729 格）全量写一次，浏览器那边
// 重新布局 + 重绘是 200ms 量级（实测 JS 只占 1ms，其余全是 (program)）；
// 而这些格子绝大多数整局都不会进视口。没排到的格子还停在条带几何
// （left = i*step，几千到几十万像素），横向被裁掉，既看不见也不参与绘制。
var BAND_ROWS = 3;                      // 视口上下各多排几行，快速甩动也来不及露白

function placeRow(r) {
    var info = state.info;
    if (!info || !placedRows || r < 0 || r >= gridGeo.rows) {
        return;
    }
    placedRows[r] = 1;
    var cols = gridGeo.cols;
    var cellW = gridGeo.cellW;
    var cellH = gridGeo.cellH;
    var thumbH = gridGeo.thumbH;
    var top = GRID_TOP_PAD + r * gridGeo.rowH;
    for (var c = 0; c < cols; c++) {
        var i = r * cols + c;
        if (i >= state.cells.length) {
            break;
        }
        var cell = state.cells[i];
        var thumb = cell.firstChild;
        cell.style.left = (GRID_SIDE_PAD + c * (cellW + GRID_GAP)) + "px";
        // 垂直居中仍交给 CSS 的 translateY(-50%)：写 top 中心点，
        // 这样条带态和网格态的基准变换一致，位置动画不会在首尾跳一下。
        cell.style.top = (top + cellH / 2) + "px";
        cell.style.width = cellW + "px";
        if (thumb && thumb.style) {
            thumb.style.height = thumbH + "px";
            thumb.style.backgroundSize = gridGeo.bgW + "px " + gridGeo.bgH + "px";
            thumb.style.backgroundPosition =
                (-(i % info.cols) * cellW) + "px " +
                (-Math.floor(i / info.cols) * thumbH) + "px";
        }
    }
}

function bandRows() {
    var view = state.view;
    if (!view || !gridGeo.rowH) {
        return [0, 0];
    }
    var top = view.scrollTop || 0;
    // 展开动画途中 clientHeight 还在长：按最终高度算，别只排眼前那一小条
    var viewH = Math.max(view.clientHeight || 0, expanded ? fullH : 0);
    var r0 = Math.max(0, Math.floor((top - GRID_TOP_PAD) / gridGeo.rowH) - BAND_ROWS);
    var r1 = Math.min(gridGeo.rows - 1,
        Math.ceil((top + viewH) / gridGeo.rowH) + BAND_ROWS);
    return [r0, r1];
}

function layoutBand() {
    if (!gridMode || !placedRows || !gridGeo.cols) {
        return;
    }
    var band = bandRows();
    for (var r = band[0]; r <= band[1]; r++) {
        if (!placedRows[r]) {
            placeRow(r);
        }
    }
}

// 容器整体滚一行（不是逐像素跟着走）
function scrollToIndex(index, instant) {
    var view = state.view;
    if (!view || !gridGeo.cols || index < 0) {
        return 0;
    }
    var viewH = view.clientHeight || 0;
    var row = Math.floor(index / gridGeo.cols);
    // 行位置直接算（不再维护 gridTops：懒排之后只有附近几行有值）
    var top = GRID_TOP_PAD + row * gridGeo.rowH -
        Math.max(0, (viewH - gridGeo.cellH) / 2);
    if (row === 0) {
        top = 0;                        // 第一行：顶到最上，别把上面的留白滚掉
    }
    var contentH = gridGeo.rows * gridGeo.rowH + GRID_TOP_PAD;
    var max = Math.max(0, contentH - viewH);
    top = Math.max(0, Math.min(max, top));
    scrollTarget = Math.round(top);
    // 这次滚动是我们自己发起的：平滑滚动途中 scrollTop 一路都是中间值，
    // 不能让 onGridScroll 把它当成「用户在翻墙」
    selfScrollUntil = Date.now() + (instant ? 260 : 1000);
    lastScrollDist = Infinity;          // 新的目标：距离从无穷远开始收敛
    try {
        if (typeof view.scrollTo === "function") {
            view.scrollTo({ top: top, behavior: instant ? "auto" : "smooth" });
        } else {
            view.scrollTop = top;
        }
    } catch (e) {
        view.scrollTop = top;
    }
    layoutBand();                       // 目的地那几行先排好，滑过去不会露白
    return scrollTarget;
}

// ---------------------------------------------------------------- 条带 → 网格 的位置过渡
// 可见格子的索引区间：按几何算出来，别对全部格子调 getBoundingClientRect。
// 长片（729 格）时逐格量 rect 会让变网格那一下卡 300ms 以上（实测 729×2 次
// 取布局 = 333ms）；区间只覆盖视口里的那几十格。
function visibleIndexRange() {
    var view = state.view;
    var n = state.cells.length;
    if (!view || !n) {
        return [0, -1];
    }
    if (gridMode) {
        var cols = Math.max(1, gridGeo.cols || 1);
        var rowH = gridGeo.rowH || 1;
        var top = view.scrollTop || 0;
        var viewH = view.clientHeight || 0;
        var r0 = Math.max(0, Math.floor((top - GRID_TOP_PAD) / rowH) - 1);
        var r1 = Math.min(Math.max(0, gridGeo.rows - 1),
            Math.ceil((top + viewH) / rowH) + 1);
        return [r0 * cols, Math.min(n - 1, (r1 + 1) * cols - 1)];
    }
    if (!state.step || !state.itemW) {
        return [0, n - 1];
    }
    // 条带态：滑块位移 + 格子步长直接反推横向可见区间
    var t = state.translate === null ? 0 : state.translate;
    var w = view.clientWidth || 0;
    var i0 = Math.max(0, Math.floor((-t - state.itemW) / state.step) - 1);
    var i1 = Math.min(n - 1, Math.ceil((w - t) / state.step) + 1);
    return [i0, Math.max(i0, i1)];
}

function visibleCells() {
    var view = state.view;
    var out = [];
    if (!view || !state.cells.length) {
        return out;
    }
    // 交换布局前记下「当前看得见的格子」在屏幕上的位置，换完再补回原位、
    // 让它们滑到各自的新位置上（FLIP）。只处理可见的那几十格，其余本来
    // 就在裁剪区外，跟着容器长高一行行露出来就行。
    var range = visibleIndexRange();
    var vr = view.getBoundingClientRect();
    for (var i = range[0]; i <= range[1]; i++) {
        var cell = state.cells[i];
        if (!cell || !cell.getBoundingClientRect) {
            continue;
        }
        var r = cell.getBoundingClientRect();
        if (!r.width || !r.height) {
            continue;
        }
        if (r.bottom <= vr.top + 2 || r.top >= vr.bottom - 2) {
            continue;
        }
        // 缩略图高度是我们自己写进去的，不用再量一次
        var thumb = cell.firstChild;
        var th = thumb && thumb.style ? (parseFloat(thumb.style.height) || 0) : 0;
        out.push({ cell: cell, thumb: thumb, thumbH: th, left: r.left, top: r.top,
            width: r.width, height: r.height });
    }
    return out;
}

function flipCells(before, ms) {
    if (!before || !before.length || ms <= 0) {
        return;
    }
    for (var i = 0; i < before.length; i++) {
        var item = before[i];
        var cell = item.cell;
        if (!cell || !cell.parentNode || !cell.getBoundingClientRect) {
            continue;
        }
        var r = cell.getBoundingClientRect();
        if (!r.width) {
            continue;
        }
        var dx = item.left - r.left;
        var dy = item.top - r.top;
        var dw = item.width - r.width;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(dw) < 1) {
            continue;
        }
        slideThumb(item, ms);
        slideCell(cell, dx, dy, dw, ms);
    }
}

// 缩略图高度（格子高度跟着图走）也过一遍：不然换布局那一帧图会先被压扁
function slideThumb(item, ms) {
    var thumb = item.thumb;
    if (!thumb || !item.thumbH || typeof thumb.animate !== "function") {
        return;
    }
    var h1 = parseFloat(thumb.style.height) || 0;
    if (!h1 || Math.abs(h1 - item.thumbH) < 1) {
        return;
    }
    try {
        thumb.animate([
            { height: item.thumbH + "px" },
            { height: h1 + "px" }
        ], { duration: ms, easing: "cubic-bezier(.4,0,.2,1)" });
    } catch (e) {
        // ignore
    }
}

function slideCell(cell, dx, dy, dw, ms) {
    if (typeof cell.animate !== "function") {
        return;
    }
    var left = parseFloat(cell.style.left) || 0;
    var top = parseFloat(cell.style.top) || 0;
    var width = parseFloat(cell.style.width) || 0;
    if (!width) {
        return;
    }
    try {
        cell.animate([
            { left: (left + dx) + "px", top: (top + dy) + "px", width: (width + dw) + "px" },
            { left: left + "px", top: top + "px", width: width + "px" }
        ], { duration: ms, easing: "cubic-bezier(.4,0,.2,1)" });
    } catch (e) {
        // 老内核不支持 WAAPI：不做过渡，布局照样是对的
    }
}

// 条带里正中间那一格（浏览态就是用户正看着的那格），没有就退回播放位置
function focusIndex() {
    var idx = expanded ? -1 : centerIndex();
    if (idx >= 0) {
        return idx;
    }
    var i = state.current;
    if (i < 0 && state.info && state.info.interval) {
        i = Math.round((state.play || 0) / state.info.interval);
    }
    return Math.max(0, Math.min(state.cells.length - 1, i || 0));
}

function morphToGrid() {
    if (!state.info || !state.containers || gridMode) {
        return;
    }
    var before = visibleCells();
    var index = focusIndex();
    enterGrid(index);
    flipCells(before, MORPH_MS);
}

// ---------------------------------------------------------------- 网格 → 条带（展开动画的逆向）
// 以前收回是「内容淡出 → 高度缩回 → 最后才换回条带」，中间那一段只剩一块
// 黑底在缩，用户看到的就是「直接一黑就复原」。现在照展开那套反向做：
// 先量出墙里每格现在的屏幕位置，立刻换成条带布局（滑块位移 + 格子尺寸都归位），
// 再用 WAAPI 把格子从原位滑到条带里各自的位置，黑底同步淡出。
//
// 目标位置是解析出来的，不逐格量 DOM：条带态第 i 格左缘 = 视口左 + 滑块位移 +
// 内联 left；垂直中心 = 面板底边 - 条带高度 / 2（.videoOsdBottom 是 fixed
// bottom:0，高度收缩时底边不动）。这样一次回流都不用。
// 网格 → 条带的 FLIP：进来的格子全都动（墙里看得见的这几十格），目标在
// 屏幕外的也照动——它们飞出去时本来就被裁掉，但相邻格子不会「一个飞、一个
// 已就位」那样叠成两层。上限 120 只是防极端情况。
var BACK_FLIP_MAX = 120;

function flipBackToStrip(before, ms) {
    var view = state.view;
    if (!view || !before || !before.length || ms <= 0) {
        return;
    }
    var vr = view.getBoundingClientRect();
    // 目标用「当前」视口中心，而不是收完之后的条带中心：收缩动画还在跑，
    // 格子此刻的 CSS 锚点是当前高度的 50%；用最终高度算，首帧会先往上跳一下。
    // 竖向剩下的位移交给高度收缩带着走（底边固定，格子跟着往下落）。
    var midY = (vr.top + vr.bottom) / 2;
    var baseX = vr.left + (state.translate || 0);
    var n = Math.min(before.length, BACK_FLIP_MAX);
    for (var i = 0; i < n; i++) {
        var item = before[i];
        var cell = item.cell;
        var thumb = item.thumb;
        if (!cell || !cell.parentNode || typeof cell.animate !== "function") {
            continue;
        }
        var left = parseFloat(cell.style.left) || 0;
        var w = parseFloat(cell.style.width) || 0;
        if (!w) {
            continue;
        }
        var targetLeft = baseX + left;
        var dx = item.left - targetLeft;
        var dy = (item.top + (item.height || 0) / 2) - midY;
        try {
            cell.animate([
                {
                    transform: "translate(" + dx + "px," + dy + "px) translateY(-50%)",
                    width: item.width + "px"
                },
                { transform: "translateY(-50%)", width: w + "px" }
            ], { duration: ms, easing: "cubic-bezier(.4,0,.2,1)" });
        } catch (e) {
            // 老内核不支持 WAAPI：不做过渡，位置照样是对的
            continue;
        }
        var h1 = thumb && thumb.style ? (parseFloat(thumb.style.height) || 0) : 0;
        if (thumb && item.thumbH && h1 && Math.abs(h1 - item.thumbH) > 1 &&
                typeof thumb.animate === "function") {
            try {
                thumb.animate([
                    { height: item.thumbH + "px" },
                    { height: h1 + "px" }
                ], { duration: ms, easing: "cubic-bezier(.4,0,.2,1)" });
            } catch (e) {
                // ignore
            }
        }
    }
}

function morphToStrip(ms) {
    if (!gridMode || !state.info || !state.view) {
        return false;
    }
    var before = visibleCells();
    leaveGrid();                        // 摘网格/铺满，贴回条带几何（格子、滑块一起归位）
    flipBackToStrip(before, ms);
    return true;
}

// ---------------------------------------------------------------- 整屏内容区下拉收起
// 只认「内容已经滚到顶」时的向下手势：其它情况留给浏览器原生滚动。
// 触屏事件要自己 preventDefault（非 passive），否则纵向手势会被当成滚动滚走。
function onPullStart(event) {
    if (!expanded || !gridMode || !state.view) {
        return;
    }
    if (!event.touches || event.touches.length !== 1) {
        return;
    }
    if (state.view.scrollTop > 0) {
        return;
    }
    var t = event.touches[0];
    pull = { x0: t.clientX, y0: t.clientY, moved: false, height: fullH };
}

function onPullMove(event) {
    if (!pull || !expanded || !state.view) {
        return;
    }
    var t = event.touches && event.touches[0];
    if (!t) {
        return;
    }
    var dx = t.clientX - pull.x0;
    var dy = t.clientY - pull.y0;
    if (!pull.moved) {
        if (dy < PULL_SLOP || Math.abs(dy) < Math.abs(dx) * 1.2) {
            return;
        }
        pull.moved = true;
        var c = state.containers;
        c.classList.add(DRAG_CLASS);
        c.style.transition = "none";
        setHeight(fullH);
    }
    var h = Math.max(stripH, Math.min(fullH, fullH - dy));
    pull.height = h;
    setHeight(h);
    if (event.cancelable) {
        event.preventDefault();
    }
}

function onPullEnd() {
    if (!pull) {
        return;
    }
    var d = pull;
    pull = null;
    if (!d.moved) {
        return;
    }
    // 内容区下拉：行程超过阈值就收（和把手同一个下限）
    if (d.height <= fullH - Math.max(36, (fullH - stripH) * CLOSE_RATIO)) {
        collapse(false);
    } else {
        expand();
    }
}

// ---------------------------------------------------------------- 展开 / 收回
function expand() {
    if (!state.info || !state.cells.length || !state.containers) {
        return false;
    }
    captureStripHeight();
    fullH = fullHeight();
    if (collapseTimer) {             // 收起动画还没走完又拉开了：作废收尾
        clearTimeout(collapseTimer);
        collapseTimer = null;
    }
    restoreSlider();                 // 收起时淡出的内容得先淡回来
    if (!gridMode) {
        morphToGrid();                  // 没经过拖动（调试入口 / 老路径）也走同一段过渡
    }
    var c = state.containers;
    c.classList.remove(DRAG_CLASS);
    c.style.removeProperty("background-color");   // 收回途中淡出的底色残留
    c.style.transition = "height " + ANIM_MS + "ms cubic-bezier(.2,.9,.2,1)";
    setHeight(fullH);
    expanded = true;
    lastIndex = -1;
    chromeOff(true);                 // 整屏浏览：播放器自己的悬浮控件先退场
    syncExpanded(state.play, true);
    syncGrip();
    doc.addEventListener("keydown", onKeyDown, true);
    armHitProbe();                   // 诊断：下一摸打到哪个元素（服务端日志）
    return true;
}

// 旧版收起时会把墙淡出；现在收回走位置过渡（morphToStrip），
// 这里只负责把可能残留的内联透明度/过渡摘干净。
function restoreSlider() {
    var s = state.sliderEl;
    if (!s || !s.style) {
        return;
    }
    s.style.removeProperty("transition");
    s.style.removeProperty("opacity");
}

function collapse(immediate) {
    var c = state.containers;
    var was = expanded || gridMode;
    expanded = false;
    lastIndex = -1;
    scrollTarget = 0;
    cancelFollowResume();               // 收起了就别再排队归位
    doc.removeEventListener("keydown", onKeyDown, true);
    if (collapseTimer) {
        clearTimeout(collapseTimer);
        collapseTimer = null;
    }
    if (!c || !was) {
        if (c) {
            c.classList.remove(DRAG_CLASS);
            c.style.removeProperty("transition");
            c.style.removeProperty("height");
            c.style.removeProperty("background-color");
        }
        if (gridMode) {
            leaveGrid();
        }
        chromeOff(false);
        syncGrip();
        return;
    }
    if (immediate) {
        c.classList.remove(DRAG_CLASS);
        c.style.removeProperty("transition");
        c.style.removeProperty("height");
        c.style.removeProperty("background-color");
        leaveGrid();
        restoreSlider();
        chromeOff(false);
        syncGrip();
        return;
    }
    // 收回 = 展开的逆向：高度滑回收起值，同时格子从墙里滑回条带（morphToStrip），
    // 网格那层深色底原地淡出。以前这里是「内容淡出 → 只剩黑底在缩 → 最后才换回
    // 条带」，看着就是「一黑就复原」。
    if (!stripH) {
        captureStripHeight();
    }
    c.classList.remove(DRAG_CLASS);
    c.style.transition = "height " + ANIM_MS + "ms ease-out, background-color " +
        FADE_MS + "ms ease-out";
    c.style.backgroundColor = "rgba(6,6,6,.86)";   // 先钉住网格期那块深色底
    setHeight(stripH);
    morphToStrip(COLLAPSE_MS);
    var fadeBg = function () {
        if (!expanded) {
            c.style.backgroundColor = "rgba(6,6,6,0)";
        }
    };
    if (typeof global.requestAnimationFrame === "function") {
        global.requestAnimationFrame(fadeBg);
    } else {
        fadeBg();
    }
    collapseTimer = setTimeout(function () {
        collapseTimer = null;
        if (expanded) {
            return;
        }
        c.style.removeProperty("transition");
        c.style.removeProperty("height");
        c.style.removeProperty("background-color");
        c.style.removeProperty("opacity");
        restoreSlider();
        chromeOff(false);                // 收回条带：把播放器自己的悬浮控件还回去
        syncGrip();
    }, Math.max(ANIM_MS, COLLAPSE_MS) + 60);
}

function onKeyDown(event) {
    var key = event.key;
    if (key === "Escape" || key === "Esc" || event.keyCode === 27) {
        event.preventDefault();
        event.stopPropagation();
        collapse(false);
    }
}

// 换片 / 关标签：立刻回到条带态（不演收起动画）
function resetExpand() {
    collapse(true);
}

function isExpanded() {
    return expanded;
}

// ---------------------------------------------------------------- 跟播
// 高亮由 updateHighlight（条带那套，按 interval 取整）负责；这里只负责
// 「跨格才把容器整体滚一行」
function syncExpanded(seconds, force) {
    if (!gridMode || !state.info) {
        return -1;
    }
    layoutBand();       // 面板长高 / 滚动了：把视口附近还没排的行补上（每帧也就几次查表）
    var index = state.current;
    if (index < 0) {
        index = Math.min(state.cells.length - 1,
            Math.max(0, Math.round(seconds / state.info.interval)));
    }
    if (!force && index === lastIndex) {
        return index;
    }
    lastIndex = index;
    // 用户自己在墙上翻（滚轮/拖动/滚动条）之后就不再自动跟播：以前播放每到
    // interval 就把墙整体滚一行，正在看的那一片会被硬拽回播放位置。
    if (expanded && (force || !followOff)) {
        scrollToIndex(index, false);
    }
    return index;
}

// 用户自己翻墙：暂时停止跟播，但停手 BROWSE_HOLD_MS 之后要自己滑回播放位置
// （和条带那套「浏览态」一个节奏——不是永久脱钩，用户明确要这一条）。
var followTimer = null;

function cancelFollowResume() {
    if (followTimer) {
        clearTimeout(followTimer);
        followTimer = null;
    }
}

function armFollowResume() {
    cancelFollowResume();
    followTimer = setTimeout(function () {
        followTimer = null;
        if (!gridMode || !expanded) {
            return;
        }
        followOff = false;
        lastIndex = -1;                 // 清掉，强制下面这一下真的滚
        syncExpanded(state.play, true);
    }, BROWSE_HOLD_MS);
}

// 用户自己在翻墙：停跟播 + 重新计时
function markUserBrowsing() {
    followOff = true;
    armFollowResume();
}

function onGridUserGesture() {
    if (!gridMode || !expanded) {
        return;
    }
    markUserBrowsing();
}

// 兜底：滚动条拖拽/键盘滚动不经过上面的手势事件，用「滚到的位置和我们的目标
// 不一致」来判定。自己调的 scrollTo 期间（时间窗内、或者 scrollTop 正在向目标
// 逼近）不算用户在翻——平滑滚动几千像素能跑 1s 以上，光靠时间窗会把尾巴当成
// 用户操作，归位刚滑回来就又被判成「在翻墙」，跟播再也不恢复。
var lastScrollDist = Infinity;

function onGridScroll() {
    if (!gridMode || !expanded) {
        return;
    }
    layoutBand();                       // 滚到新的行：先把那几行排上
    var v = state.view;
    if (!v) {
        return;
    }
    var dist = Math.abs(v.scrollTop - scrollTarget);
    if (Date.now() < selfScrollUntil) {
        lastScrollDist = dist;          // 时间窗内：自己滚的（平滑滚动途中全是中间值）
        return;
    }
    if (lastScrollDist !== Infinity && dist < lastScrollDist - 0.5) {
        lastScrollDist = dist;          // 已经越过时间窗：只要还在向目标逼近，仍算自己滑的
        return;
    }
    lastScrollDist = dist;
    if (dist > 8) {
        // 惯性滚动会连续来一串 scroll：每次重新计时，停手 4s 才归位
        markUserBrowsing();
    }
}

function onGridClick(event) {
    if (!gridMode || !state.info) {
        return;
    }
    var target = event.target;
    var cell = target && target.closest ? target.closest(".sjpPtlCell") : null;
    if (!cell) {
        return;
    }
    var frame = parseInt(cell.getAttribute("data-frame"), 10);
    if (isNaN(frame)) {
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    // 点了某一格 = 回到「跟播」：seek 之后墙要滑到那一格（lastIndex 清掉，
    // 下一帧 syncExpanded 才会真的滚过去）
    cancelFollowResume();
    followOff = false;
    lastIndex = -1;
    seekSeconds(frame * state.info.interval);
}

function bindView(view) {
    if (!view) {
        return;
    }
    view.addEventListener("click", onGridClick);
    view.addEventListener("touchstart", onPullStart, { passive: true });
    view.addEventListener("touchmove", onPullMove, { passive: false });
    view.addEventListener("touchend", onPullEnd);
    view.addEventListener("touchcancel", onPullEnd);
    // 整屏态下「用户自己在翻墙」的判据：滚轮、手指、按下拖动滚动条都算；
    // 滚动事件兜住滚动条/键盘那几条不经过手势的路径。
    view.addEventListener("wheel", onGridUserGesture, { passive: true });
    view.addEventListener("touchmove", onGridUserGesture, { passive: true });
    view.addEventListener("pointerdown", onGridUserGesture);
    view.addEventListener("scroll", onGridScroll, { passive: true });
}

// ---------------------------------------------------------------- 顶带拖动
// 把手只有 24px 高，就贴在面板上沿。真机上顶栏（.skinHeader 是
// `position:fixed;top:0;left:0;right:0;z-index:1` 的整宽盒子，视频里透明但
// 照样吃触摸）会盖住这一条：手指落上去命中的是顶栏，事件冒到 document 就
// 成了「调音量/亮度」，把手连 pointerdown 都收不到 —— 表现就是「拖不动，
// 一按就是音量」。CSS 里已经让顶栏在整屏时 pointer-events:none，但客户端
// 结构随时可能再叠一层，所以再加一条按坐标判定的通道：
// 面板开着时，在 document 捕获阶段盯着「面板上沿往下 40px」这条带子里的
// 触摸，纵向拖过 8px 就接管成同一套拉高/收起，不管命中的是哪个元素。
var BAND_SLOP = 8;
var BAND_H = 32;
var band = null;

function inBand(y) {
    var c = state.containers;
    if (!c || !c.getBoundingClientRect) {
        return false;
    }
    var r = c.getBoundingClientRect();
    if (!r.height) {
        return false;
    }
    return y >= r.top - 8 && y <= r.top + BAND_H;
}

function onBandStart(event) {
    if (!state.open || drag || band) {
        return;
    }
    if (!event.touches || event.touches.length !== 1) {
        return;
    }
    var t = event.touches[0];
    if (!inBand(t.clientY)) {
        return;
    }
    captureStripHeight();
    fullH = fullHeight();
    band = {
        x0: t.clientX,
        y0: t.clientY,
        from: expanded ? fullH : stripH,
        closing: expanded,
        height: expanded ? fullH : stripH,
        moved: false,
        lastY: t.clientY,
        lastT: Date.now(),
        velocity: 0
    };
    // 就地截住，别让客户端的手势插件（document 冒泡）把这一下当音量滑，
    // 也别让它起长按 2x 的定时器。
    event.stopPropagation();
}

function onBandMove(event) {
    if (!band) {
        return;
    }
    var t = event.touches && event.touches[0];
    if (!t) {
        return;
    }
    var dx = t.clientX - band.x0;
    var dy = t.clientY - band.y0;
    if (!band.moved) {
        if (Math.abs(dy) < BAND_SLOP || Math.abs(dy) < Math.abs(dx)) {
            return;                       // 还没到阈值 / 横向手势：不接管
        }
        band.moved = true;
        var c = state.containers;
        if (!c) {
            band = null;
            return;
        }
        c.classList.add(DRAG_CLASS);
        c.style.transition = "none";
        setHeight(band.from);
        chromeOff(true);
    }
    var now = Date.now();
    var dt = now - band.lastT;
    if (dt > 0) {
        var v = (t.clientY - band.lastY) / dt;
        band.velocity = band.velocity * 0.3 + v * 0.7;
        band.lastY = t.clientY;
        band.lastT = now;
    }
    var h = Math.max(stripH, Math.min(fullH, band.from - dy));
    band.height = h;
    setHeight(h);
    if (event.cancelable) {
        event.preventDefault();
    }
    event.stopPropagation();
}

function onBandEnd(event) {
    if (!band) {
        return;
    }
    var d = band;
    band = null;
    if (!d.moved) {
        chromeOff(expanded);               // 只是按住/点了一下：静静还回去
        return;
    }
    // 拖过就别再让浏览器补一次 click（顶栏/其它覆盖层上的命中会被当成点了按钮）
    if (event && event.cancelable) {
        event.preventDefault();
    }
    event && event.stopPropagation && event.stopPropagation();
    settleDrag(d, d.height, d.lastY - d.y0);
}

function bindBand() {
    doc.addEventListener("touchstart", onBandStart, true);
    doc.addEventListener("touchmove", onBandMove, true);
    doc.addEventListener("touchend", onBandEnd, true);
    doc.addEventListener("touchcancel", onBandEnd, true);
}

// 一次性诊断：整屏之后第一下触摸打到哪儿了（服务端日志看 __ptl_hit_*）。
// 参数：命中把手=1/0、x、y、面板 top/height、把手 top/height、命中元素的类名。
function armHitProbe() {
    if (probeArmed) {
        return;
    }
    probeArmed = true;
    var fired = false;
    var handler = function (event) {
        if (fired) {
            return;
        }
        fired = true;
        probeArmed = false;
        doc.removeEventListener("touchstart", handler, true);
        try {
            var t = event.touches && event.touches[0];
            if (!t) {
                return;
            }
            var grip = state.panel && state.panel.querySelector ?
                state.panel.querySelector(".sjpPtlGrip") : null;
            var gr = grip ? grip.getBoundingClientRect() : null;
            var c = state.containers;
            var cr = c ? c.getBoundingClientRect() : null;
            var hit = doc.elementFromPoint ? doc.elementFromPoint(t.clientX, t.clientY) : null;
            var name = "none";
            if (hit) {
                name = hit.className && typeof hit.className === "string" ?
                    hit.className.replace(/[^a-zA-Z]/g, "").slice(0, 18) :
                    String(hit.tagName || "").toLowerCase();
            }
            var inGrip = gr && t.clientX >= gr.left && t.clientX <= gr.right &&
                t.clientY >= gr.top && t.clientY <= gr.bottom ? 1 : 0;
            var parts = [BUILD, "hit", inGrip, Math.round(t.clientX), Math.round(t.clientY),
                cr ? Math.round(cr.top) : -1, cr ? Math.round(cr.height) : -1,
                gr ? Math.round(gr.top) : -1, gr ? Math.round(gr.height) : -1,
                expanded ? 1 : 0, name];
            var img = new global.Image();
            img.src = probeUrl(parts);
        } catch (e) {
            // 诊断失败不影响功能
        }
    };
    doc.addEventListener("touchstart", handler, true);
}

function isGridMode() {
    return gridMode;
}

function expandDebug() {
    return {
        expanded: expanded,
        grid: gridMode,
        cols: gridGeo.cols,
        cellW: gridGeo.cellW,
        cellH: gridGeo.cellH,
        rows: gridGeo.rows,
        stripH: stripH,
        fullH: fullH,
        top: scrollTarget,
        scrollTop: state.view ? Math.round(state.view.scrollTop || 0) : 0,
        follow: !followOff
    };
}

export { mountGrip, bindView, bindBand, expand, collapse, resetExpand, layoutExpanded, syncExpanded, isExpanded, isGridMode, expandDebug };
