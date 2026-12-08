/*
 * SJP · 播放页「预览」时间轴
 * ---------------------------------------------------------------------------
 * 上游 Emby 网页客户端播放界面的 OSD 本来是「信息 / 章节 / 演职人员」三个
 * 标签，这里再挂第四个「预览」：一条随播放居中滚动的缩略图带。
 *
 * 时间源优先 <video>（网页端），没有就用 playbackManager 报时（Android 端
 * WebView + 原生播放器没有 <video>，旧版本会因此整条带子停住）。
 *
 * 视觉按 Emby 自己的「章节」标签对齐，不照抄 Stash 场景页的 scrubber：
 *   · 16:9 缩略图 + 圆角 + 整块居中，背景透明（不再铺一块黑底）；
 *   · 每格图下居中一行起始时刻（不是 Stash 的「0:00 - 0:09」区间）；
 *   · 当前格用主题金描边 + 时刻变金，没有贯穿全高的白色游标；
 *   · 没有两侧翻页箭头，鼠标拖动 / 触屏滑动 / 滚轮都能平移带子；
 *   · 拖动灵敏度随速度变：慢慢拖 1:1（跟手），划得快放大到 2.5 倍（一次扫过整段）；
 *   · 拖动 / 滚轮只「看」不动播放进度：手停 4 秒后条带自己滑回当前播放位置，
 *     不是一帧瞬移 —— 按距离 smoothstep 缓出（约 0.24~0.78s）；
 *   · 点击某一格直接跳到那一刻（和 Stash 原版一致：能拖也能点）；
 *   · 滑动/滚动时不弹时刻气泡、不改高亮：金色高亮始终钉在「正在播放」的那一格，
 *     只在点击 seek 之后才跟着跳（浏览时高亮会随那只格子滑出视野）。
 *
 * 数据全部来自本代理已有的拖动预览通道，不新增服务端接口：
 *   Videos/{itemId}/Trickplay/{w}/tiles.m3u8  → 每格尺寸/网格/间隔
 *   Videos/{itemId}/Trickplay/{w}/0.jpg       → 整张雪碧图
 *
 * OSD 的标签机是 Emby 自己的 videoosd.js，它把按钮/面板的 NodeList 在构造时
 * 抓死（bottomTabButtons / tabContainers），运行时插第四个标签塞不进去。
 * 所以本脚本自管标签：按钮不用 emby-tab-button 类（避开它的点击代理），
 * 面板用 videoosd-tab 类 + 自己的开关状态；打开时把 tabs.selectedTabIndex
 * 设成 6，让 OSD 的自动隐藏逻辑认为「有标签开着」而保持显示。
 */
/*
 * SJP · 播放页「预览」时间轴 —— 入口
 * ------------------------------------------------------------------------
 * 构建：node build.mjs preview-timeline  →  dist/sjp-preview-timeline.js
 *
 * import 顺序 = 模块体执行顺序；原文件里没有归入任何模块的语句
 * （«assign:global.SJPPreviewTimeline», «call:start»）按原顺序留在本文件末尾。
 */

import { global } from './env.js';
import { STYLE_ID, doc, state } from './10-constants.js';
import './20-styles.js';
import './30-format.js';
import './40-playback.js';
import { resetOsdState } from './50-osd.js';
import { closeTab } from './55-tabbar.js';
import { collapse, expand, expandDebug, bindBand } from './58-expand.js';
import './60-data.js';
import './65-geometry.js';
import { gainForSpeed } from './70-browse.js';
import { stopLoop } from './75-loop.js';
import { onPointerMove, onPointerUp } from './80-pointer.js';
import { start, tick } from './90-tick.js';

global.SJPPreviewTimeline = {
    tick: tick,
    debug: function () {
        return {
            open: state.open, pm: !!state.pm, raf: !!state.raf,
            shown: state.shown, play: state.play, translate: state.translate,
            browsing: state.browsing, settling: !!state.settle,
            dragSpeed: state.dragSpeed, dragGain: gainForSpeed(state.dragSpeed),
            cells: state.cells.length, itemW: state.itemW, span: state.span,
            video: !!state.video, duration: state.duration, itemId: state.itemId,
            natSec: state.natSec, natAt: Math.round(state.natAt),
            expand: expandDebug()
        };
    },
    // 整屏网格：控制台里可以直接 SJPPreviewTimeline.grid.expand() / close()
    grid: {
        expand: expand,
        close: collapse,
        state: expandDebug
    },
    destroy: function () {
        collapse(true);
        if (state.timer) {
            clearInterval(state.timer);
            state.timer = null;
        }
        stopLoop();
        if (state.boundTabs && state.boundHandler) {
            state.boundTabs.removeEventListener("beforetabchange", state.boundHandler);
        }
        state.boundTabs = null;
        state.boundHandler = null;
        if (state.view) {
            state.view.removeEventListener("pointermove", onPointerMove);
            state.view.removeEventListener("pointerup", onPointerUp);
            state.view.removeEventListener("pointercancel", onPointerUp);
        }
        closeTab(true);
        if (state.btn && state.btn.parentNode) {
            state.btn.parentNode.removeChild(state.btn);
        }
        if (state.panel && state.panel.parentNode) {
            state.panel.parentNode.removeChild(state.panel);
        }
        var style = doc.getElementById(STYLE_ID);
        if (style && style.parentNode) {
            style.parentNode.removeChild(style);
        }
        resetOsdState();
    }
};

start();
bindBand();     // 顶带拖动通道：不依赖命中的是把手还是顶栏

