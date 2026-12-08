/*! SJP · 播放页「预览」时间轴 | 由 webclient-jscss/src/preview-timeline 构建，勿手改本文件 | sjp-preview-timeline.js */
(() => {
  // src/preview-timeline/env.js
  var global = window;

  // src/preview-timeline/10-constants.js
  var doc = global.document;
  var BUILD = "d1206c";
  var STYLE_ID = "sjpPtlStyle";
  var BTN_CLASS = "sjpPtlTab";
  var PANEL_CLASS = "sjpPtlPanel";
  var OPEN_CLASS = "sjpPtlOpen";
  var TAB_INDEX = 6;
  var BROWSE_HOLD_MS = 4e3;
  var GAIN_SLOW = 1;
  var GAIN_FAST = 2.5;
  var SPEED_SLOW = 0.15;
  var SPEED_FAST = 0.9;
  var SPEED_EMA = 0.5;
  var WHEEL_GAIN = 1.5;
  var SETTLE_MIN_MS = 240;
  var SETTLE_MAX_MS = 780;
  var SETTLE_MS_PER_PX = 0.6;
  var SEEK_HOLD_MS = 2e3;
  var GAP = 10;
  var MAX_ITEM_H = 132;
  var MIN_ITEM_H = 72;
  var TEXT_H = 22;
  var RESYNC_LIMIT = 0.8;
  var state = {
    pm: null,
    pmLoading: false,
    osd: null,
    btn: null,
    panel: null,
    tabs: null,
    slider: null,
    containers: null,
    // 胶片带
    view: null,
    sliderEl: null,
    cells: [],
    video: null,
    info: null,
    itemId: "",
    token: 0,
    open: false,
    // 关标签：和原版一样先让容器高度收 0.4s，收完（transitionend / 兜底定时器）
    // 再 hide + 摘面板；closing 只在这段过渡里为真。
    closing: false,
    closeTimer: null,
    boundContainers: null,
    boundContainersHandler: null,
    boundOsdNode: null,
    boundOsdHandler: null,
    current: -1,
    // 几何/时间
    itemW: 0,
    itemH: 0,
    step: 0,
    span: 0,
    translate: null,
    duration: 0,
    lastSeconds: -1,
    lastHostHeight: 0,
    lastHostWidth: 0,
    // 动画：rAF 逐帧推算，不经 CSS 过渡
    raf: null,
    lastFrame: 0,
    shown: 0,
    // 条带锚定的时刻（浏览态下 = 视口正中）
    play: 0,
    // 真实播放时刻：高亮只认它，与浏览位置无关
    natSec: -1,
    natAt: 0,
    // 交互
    dragging: false,
    dragPointer: null,
    dragStartX: 0,
    dragMoved: false,
    dragTarget: 0,
    // 拖动累积目标（浮点 px，避免亚像素增量被丢掉）
    dragLastX: 0,
    dragLastT: 0,
    dragSpeed: null,
    // px/ms 的平滑估计，决定当前灵敏度
    // 浏览态：只平移带子看缩略图，不改播放进度；停手 BROWSE_HOLD_MS 后自动跟播
    browsing: false,
    browseTimer: null,
    // 归位滑行：{from, start, dur}，点击 seek 时带固定终点 {from, to, start, dur}。
    // 浏览结束时用它把带子缓动滑回播放位置，而不是下一帧直接瞬移过去。
    settle: null,
    // 点击 seek 后的宽限：{to, at}。视频还没 seek 到位时，时间源上报的
    // 旧位置会把条带拉回去，这段时间忽略它。
    seekHold: null
  };
  function log() {
    try {
      if (!global.console) {
        return;
      }
      var args = ["[SJP 预览]"].concat(Array.prototype.slice.call(arguments));
      (console.log || console.warn).apply(console, args);
    } catch (e) {
    }
  }

  // src/preview-timeline/20-styles.js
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
      '.sjpPtlTab::before{content:" ";position:absolute;top:0;left:-1em;right:-1em;',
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
      "scrollbar-width:none}",
      // 滚动条会挤掉一列宽，藏掉更干净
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

  // src/preview-timeline/30-format.js
  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }
  function fmtTime(seconds) {
    seconds = Math.max(0, Math.round(seconds || 0));
    var h = Math.floor(seconds / 3600);
    var m = Math.floor(seconds % 3600 / 60);
    var s = seconds % 60;
    return (h ? h + ":" + pad2(m) : String(m)) + ":" + pad2(s);
  }

  // src/preview-timeline/40-playback.js
  function apiClient() {
    try {
      if (global.ApiClient) {
        return global.ApiClient;
      }
    } catch (e) {
    }
    return null;
  }
  function withKey(url) {
    var api = apiClient();
    var token = "";
    try {
      token = api && typeof api.accessToken === "function" ? api.accessToken() : api && api._accessToken || "";
    } catch (e) {
      token = "";
    }
    if (!token) {
      return url;
    }
    return url + (url.indexOf("?") >= 0 ? "&" : "?") + "api_key=" + encodeURIComponent(token);
  }
  function ensurePlaybackManager() {
    if (state.pm || state.pmLoading || !global.Emby || !global.Emby.importModule) {
      return;
    }
    state.pmLoading = true;
    global.Emby.importModule("./modules/common/playback/playbackmanager.js").then(function(pm) {
      state.pm = pm;
    }, function() {
      state.pmLoading = false;
    });
  }
  function currentItemId() {
    try {
      var pm = state.pm;
      if (pm && pm.currentItem) {
        var item = pm.currentItem(pm.getCurrentPlayer ? pm.getCurrentPlayer() : null);
        if (item && item.Id) {
          return item.Id;
        }
      }
    } catch (e) {
    }
    return "";
  }
  function positionTicks() {
    var video = doc.querySelector("video");
    if (video && !isNaN(video.currentTime) && video.currentTime > 0) {
      return Math.round(video.currentTime * 1e7);
    }
    try {
      if (state.pm && state.pm.currentTime) {
        return state.pm.currentTime() || 0;
      }
    } catch (e) {
    }
    return 0;
  }
  function seekTo(ticks) {
    try {
      if (state.pm && state.pm.seek) {
        state.pm.seek(ticks);
        return;
      }
    } catch (e) {
      log("seek 失败，改用 video 元素", e);
    }
    var video = doc.querySelector("video");
    if (video) {
      video.currentTime = ticks / 1e7;
    }
  }
  function totalSeconds() {
    if (isFinite(state.duration) && state.duration > 0) {
      return state.duration;
    }
    var info = state.info;
    if (!info) {
      return 0;
    }
    var video = usableVideo();
    if (video) {
      return video.duration;
    }
    var pm = state.pm;
    if (pm && typeof pm.duration === "function") {
      try {
        var ticks = pm.duration();
        if (ticks > 0) {
          return ticks / 1e7;
        }
      } catch (e) {
      }
    }
    return info.count * info.interval;
  }
  function usableVideo() {
    var video = state.video || doc.querySelector("video");
    if (!video) {
      return null;
    }
    if (isFinite(video.duration) && video.duration > 0) {
      return video;
    }
    if (video.readyState > 0 && !isNaN(video.currentTime)) {
      return video;
    }
    return null;
  }
  function playerPaused(pm) {
    try {
      if (pm && typeof pm.paused === "function" && pm.paused()) {
        return true;
      }
      if (pm && typeof pm.isPlaying === "function" && !pm.isPlaying()) {
        return true;
      }
    } catch (e) {
    }
    return false;
  }
  function probeUrl(parts) {
    var base = "";
    try {
      var api = apiClient();
      if (api && typeof api.serverAddress === "function") {
        base = String(api.serverAddress() || "").replace(/\/+$/, "");
      }
    } catch (e) {
      base = "";
    }
    return base + "/web/__ptl_" + parts.join("_") + ".gif?t=" + Date.now();
  }

  // src/preview-timeline/65-geometry.js
  function bindVideo() {
    var video = doc.querySelector("video");
    if (!video || video === state.video) {
      return;
    }
    state.video = video;
  }
  function layout() {
    var info = state.info;
    var view = state.view;
    if (!info || !view || !state.cells.length) {
      return;
    }
    var browsedIndex = state.browsing ? centerIndex() : -1;
    var aspect = info.cw / info.ch;
    var byWidth = (view.clientWidth || 1e3) / 5.2 / aspect;
    var itemH = Math.round(Math.min(
      MAX_ITEM_H,
      Math.max(MIN_ITEM_H, byWidth)
    ));
    var scale = itemH / info.ch;
    var itemW = Math.max(1, Math.round(info.cw * scale));
    var bgW = info.cols * info.cw * scale;
    var bgH = info.rows * info.ch * scale;
    var step = itemW + GAP;
    for (var i = 0; i < state.cells.length; i++) {
      var cell = state.cells[i];
      var thumb = cell.firstChild;
      cell.style.left = i * step + "px";
      cell.style.width = itemW + "px";
      thumb.style.height = itemH + "px";
      thumb.style.backgroundSize = bgW + "px " + bgH + "px";
      thumb.style.backgroundPosition = -(i % info.cols) * itemW + "px " + -Math.floor(i / info.cols) * itemH + "px";
    }
    state.itemW = itemW;
    state.itemH = itemH;
    state.step = step;
    state.span = (state.cells.length - 1) * step;
    state.lastHostWidth = view.clientWidth || 0;
    state.lastHostHeight = view.clientHeight || 0;
    state.translate = null;
    if (browsedIndex >= 0) {
      var baseX = (view.clientWidth || 0) / 2 - itemW / 2;
      var keep = baseX - browsedIndex * step;
      state.shown = secondsForTranslate(keep);
      applyTranslate(keep);
    } else if (state.settle) {
      applyTranslate(translateFor(state.shown));
    } else {
      var seconds = state.lastSeconds > 0 ? state.lastSeconds : positionTicks() / 1e7;
      state.shown = seconds;
      applyTranslate(translateFor(seconds));
    }
  }
  function indexAtSeconds(seconds) {
    var info = state.info;
    var count = state.cells.length;
    if (!info || !info.interval || count < 2) {
      return 0;
    }
    return Math.max(0, Math.min(count - 1, seconds / info.interval));
  }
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
      return clamped;
    }
    sliderEl.style.transform = "translateX(" + clamped + "px)";
    state.translate = clamped;
    return clamped;
  }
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
    return Math.max(0, Math.min(
      state.cells.length - 1,
      Math.round((base - state.translate) / state.step)
    ));
  }
  function secondsAtX(x) {
    var info = state.info;
    var count = state.cells.length;
    if (!state.view || !state.step || !info || !info.interval || count < 2 || state.translate === null) {
      return 0;
    }
    var u = (x - state.translate - state.itemW / 2) / state.step;
    var index = Math.max(0, Math.min(count - 1, Math.round(u)));
    return index * info.interval;
  }

  // src/preview-timeline/70-browse.js
  function enterBrowse() {
    state.settle = null;
    state.browsing = true;
    if (state.browseTimer) {
      clearTimeout(state.browseTimer);
    }
    state.browseTimer = setTimeout(function() {
      state.browseTimer = null;
      exitBrowse();
      startSettle();
    }, BROWSE_HOLD_MS);
  }
  function exitBrowse() {
    state.browsing = false;
    if (state.browseTimer) {
      clearTimeout(state.browseTimer);
      state.browseTimer = null;
    }
  }
  function nowMs() {
    return global.performance && global.performance.now ? global.performance.now() : Date.now();
  }
  function gainForSpeed(speed) {
    if (!(speed > 0)) {
      return GAIN_SLOW;
    }
    var t = (speed - SPEED_SLOW) / (SPEED_FAST - SPEED_SLOW);
    t = Math.max(0, Math.min(1, t));
    t = t * t * (3 - 2 * t);
    return GAIN_SLOW + (GAIN_FAST - GAIN_SLOW) * t;
  }
  function settleMsFor(px) {
    return Math.max(
      SETTLE_MIN_MS,
      Math.min(SETTLE_MAX_MS, SETTLE_MIN_MS + px * SETTLE_MS_PER_PX)
    );
  }
  function startSettle() {
    var view = state.view;
    if (!view || state.translate === null || state.dragging) {
      state.settle = null;
      return;
    }
    var from = secondsForTranslate(state.translate);
    var px = Math.abs(translateFor(from) - translateFor(state.play));
    state.shown = from;
    if (!(px > 1.5)) {
      state.settle = null;
      return;
    }
    state.settle = {
      from,
      start: nowMs(),
      dur: settleMsFor(px)
    };
  }
  function seekSeconds(seconds) {
    var dur = totalSeconds();
    if (!dur) {
      return;
    }
    seconds = Math.max(0, Math.min(dur, seconds));
    exitBrowse();
    state.settle = null;
    var from = state.translate === null ? state.shown : secondsForTranslate(state.translate);
    var fromX = state.translate === null ? translateFor(from) : state.translate;
    var toX = translateFor(seconds);
    var px = Math.abs(toX - fromX);
    state.seekHold = { to: seconds, at: nowMs() };
    state.play = seconds;
    state.lastSeconds = seconds;
    updateHighlight(seconds);
    seekTo(Math.round(seconds * 1e7));
    if (px > 1.5) {
      state.shown = from;
      state.settle = {
        from,
        to: seconds,
        // 固定终点：不跟 state.play 漂
        start: nowMs(),
        dur: settleMsFor(px)
      };
    } else {
      state.shown = seconds;
      applyTranslate(toX);
    }
  }
  function updateHighlight(seconds) {
    var info = state.info;
    var count = state.cells.length;
    if (!info || !info.interval || !count) {
      return;
    }
    var index = Math.min(count - 1, Math.max(0, Math.round(seconds / info.interval)));
    if (index === state.current) {
      return;
    }
    if (state.current >= 0 && state.cells[state.current]) {
      state.cells[state.current].classList.remove("sjpPtlOn");
    }
    if (state.cells[index]) {
      state.cells[index].classList.add("sjpPtlOn");
    }
    state.current = index;
  }

  // src/preview-timeline/58-expand.js
  var GRIP_CLASS = "sjpPtlGrip";
  var GRID_CLASS = "sjpPtlGrid";
  var DRAG_CLASS = "sjpPtlExpanding";
  var CHROME_CLASS = "sjpPtlChromeOff";
  var TARGET_CELL_W = 200;
  var MIN_COLS = 3;
  var MAX_COLS = 8;
  var GRID_GAP = 8;
  var GRID_ROW_GAP = 12;
  var GRID_TOP_PAD = 22;
  var GRID_SIDE_PAD = 8;
  var BLEED = "sjpPtlBleed";
  var ANIM_MS = 240;
  var MORPH_MS = 300;
  var COLLAPSE_MS = 320;
  var FADE_MS = 170;
  var MORPH_AT = 0.08;
  var TAP_SLOP = 6;
  var OPEN_RATIO = 0.35;
  var CLOSE_RATIO = 0.15;
  var FLICK_PX = 24;
  var FLICK_PX_PER_MS = 0.6;
  var PULL_SLOP = 8;
  var STRIP_H_FALLBACK = 154;
  var expanded = false;
  var gridMode = false;
  var stripH = 0;
  var fullH = 0;
  var drag = null;
  var pull = null;
  var collapseTimer = null;
  var placedRows = null;
  var gridGeo = { cols: 0, cellW: 0, cellH: 0, thumbH: 0, rowH: 0, rows: 0 };
  var scrollTarget = 0;
  var selfScrollUntil = 0;
  var followOff = false;
  var lastIndex = -1;
  var probeArmed = false;
  function viewportH() {
    return Math.max(1, global.innerHeight || doc.documentElement && doc.documentElement.clientHeight || 800);
  }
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
    return Math.max(1, global.innerWidth || doc.documentElement && doc.documentElement.clientWidth || 800);
  }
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
      return;
    }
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
      bleedW = 0;
      return;
    }
    var left = Math.max(0, Math.round(r.left));
    var right = Math.max(0, Math.round(vw - r.right));
    if (!left && !right) {
      return;
    }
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
    var grip = state.panel && state.panel.querySelector ? state.panel.querySelector("." + GRIP_CLASS) : null;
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
      from,
      height: from,
      closing: expanded,
      morphed: gridMode,
      // 甩动判定：上一次采样点 + 时间
      lastY: event.clientY,
      lastT: Date.now(),
      velocity: 0
    };
    chromeOff(true);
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
    if (drag.id !== void 0 && event.pointerId !== void 0 && event.pointerId !== drag.id) {
      return;
    }
    var dy = event.clientY - drag.y0;
    if (!drag.moved) {
      if (Math.abs(dy) < TAP_SLOP) {
        return;
      }
      drag.moved = true;
    }
    var now = Date.now();
    var dt = now - drag.lastT;
    if (dt > 0) {
      var v = (event.clientY - drag.lastY) / dt;
      drag.velocity = drag.velocity * 0.3 + v * 0.7;
      drag.lastY = event.clientY;
      drag.lastT = now;
    }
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
      dy = event.clientY - d.y0;
      h = Math.max(stripH, Math.min(fullH, d.from - dy));
    }
    if (!d.moved) {
      abortDrag();
      return;
    }
    settleDrag(d, h, dy);
  }
  function settleDrag(d, h, dy) {
    var fresh = Date.now() - d.lastT < 120;
    var flick = fresh && Math.abs(dy) >= FLICK_PX && Math.abs(d.velocity) >= FLICK_PX_PER_MS;
    if (d.closing) {
      if (flick && dy > 0) {
        collapse(false);
        return;
      }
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
      chromeOff(false);
    }
    syncGrip();
  }
  function enterGrid(index) {
    if (!state.containers) {
      return;
    }
    gridMode = true;
    lastIndex = -1;
    followOff = false;
    cancelFollowResume();
    state.containers.classList.add(GRID_CLASS);
    bleedFull(true);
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
    bleedFull(false);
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
      cell.style.top = "";
      cell.style.transform = "";
    }
    if (state.info && state.view) {
      layout();
    }
  }
  function layoutExpanded() {
    var info = state.info;
    var view = state.view;
    if (!info || !view || !state.cells.length) {
      return;
    }
    bleedFull(true);
    var w = view.clientWidth || doc.documentElement && doc.documentElement.clientWidth || global.innerWidth || 0;
    if (!w) {
      return;
    }
    var innerW = Math.max(1, w - GRID_SIDE_PAD * 2);
    var cols = Math.max(MIN_COLS, Math.min(
      MAX_COLS,
      Math.round(innerW / TARGET_CELL_W)
    ));
    var cellW = Math.max(1, Math.floor((innerW - GRID_GAP * (cols - 1)) / cols));
    var scale = cellW / info.cw;
    var thumbH = Math.max(1, Math.round(info.ch * scale));
    var cellH = thumbH + TEXT_H;
    var rowH = cellH + GRID_ROW_GAP;
    var rows = Math.ceil(state.cells.length / cols);
    gridGeo = {
      cols,
      cellW,
      cellH,
      thumbH,
      rowH,
      rows,
      bgW: Math.round(info.cols * info.cw * scale),
      bgH: Math.round(info.rows * info.ch * scale)
    };
    state.lastHostWidth = w;
    if (state.sliderEl) {
      state.sliderEl.style.transform = "none";
      state.sliderEl.style.width = "100%";
      state.sliderEl.style.height = rows * rowH + GRID_TOP_PAD + "px";
    }
    view.style.overflowY = "auto";
    view.style.overflowX = "hidden";
    placedRows = new Uint8Array(rows);
    layoutBand();
    if (expanded) {
      fullH = fullHeight();
      setHeight(fullH);
    }
    if (lastIndex >= 0) {
      scrollToIndex(lastIndex, true);
    }
  }
  var BAND_ROWS = 3;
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
      cell.style.left = GRID_SIDE_PAD + c * (cellW + GRID_GAP) + "px";
      cell.style.top = top + cellH / 2 + "px";
      cell.style.width = cellW + "px";
      if (thumb && thumb.style) {
        thumb.style.height = thumbH + "px";
        thumb.style.backgroundSize = gridGeo.bgW + "px " + gridGeo.bgH + "px";
        thumb.style.backgroundPosition = -(i % info.cols) * cellW + "px " + -Math.floor(i / info.cols) * thumbH + "px";
      }
    }
  }
  function bandRows() {
    var view = state.view;
    if (!view || !gridGeo.rowH) {
      return [0, 0];
    }
    var top = view.scrollTop || 0;
    var viewH = Math.max(view.clientHeight || 0, expanded ? fullH : 0);
    var r0 = Math.max(0, Math.floor((top - GRID_TOP_PAD) / gridGeo.rowH) - BAND_ROWS);
    var r1 = Math.min(
      gridGeo.rows - 1,
      Math.ceil((top + viewH) / gridGeo.rowH) + BAND_ROWS
    );
    return [r0, r1];
  }
  function layoutBand() {
    if (!gridMode || !placedRows || !gridGeo.cols) {
      return;
    }
    var band2 = bandRows();
    for (var r = band2[0]; r <= band2[1]; r++) {
      if (!placedRows[r]) {
        placeRow(r);
      }
    }
  }
  function scrollToIndex(index, instant) {
    var view = state.view;
    if (!view || !gridGeo.cols || index < 0) {
      return 0;
    }
    var viewH = view.clientHeight || 0;
    var row = Math.floor(index / gridGeo.cols);
    var top = GRID_TOP_PAD + row * gridGeo.rowH - Math.max(0, (viewH - gridGeo.cellH) / 2);
    if (row === 0) {
      top = 0;
    }
    var contentH = gridGeo.rows * gridGeo.rowH + GRID_TOP_PAD;
    var max = Math.max(0, contentH - viewH);
    top = Math.max(0, Math.min(max, top));
    scrollTarget = Math.round(top);
    selfScrollUntil = Date.now() + (instant ? 260 : 1e3);
    lastScrollDist = Infinity;
    try {
      if (typeof view.scrollTo === "function") {
        view.scrollTo({ top, behavior: instant ? "auto" : "smooth" });
      } else {
        view.scrollTop = top;
      }
    } catch (e) {
      view.scrollTop = top;
    }
    layoutBand();
    return scrollTarget;
  }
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
      var r1 = Math.min(
        Math.max(0, gridGeo.rows - 1),
        Math.ceil((top + viewH) / rowH) + 1
      );
      return [r0 * cols, Math.min(n - 1, (r1 + 1) * cols - 1)];
    }
    if (!state.step || !state.itemW) {
      return [0, n - 1];
    }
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
      var thumb = cell.firstChild;
      var th = thumb && thumb.style ? parseFloat(thumb.style.height) || 0 : 0;
      out.push({
        cell,
        thumb,
        thumbH: th,
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height
      });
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
        { left: left + dx + "px", top: top + dy + "px", width: width + dw + "px" },
        { left: left + "px", top: top + "px", width: width + "px" }
      ], { duration: ms, easing: "cubic-bezier(.4,0,.2,1)" });
    } catch (e) {
    }
  }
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
  var BACK_FLIP_MAX = 120;
  function flipBackToStrip(before, ms) {
    var view = state.view;
    if (!view || !before || !before.length || ms <= 0) {
      return;
    }
    var vr = view.getBoundingClientRect();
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
      var dy = item.top + (item.height || 0) / 2 - midY;
      try {
        cell.animate([
          {
            transform: "translate(" + dx + "px," + dy + "px) translateY(-50%)",
            width: item.width + "px"
          },
          { transform: "translateY(-50%)", width: w + "px" }
        ], { duration: ms, easing: "cubic-bezier(.4,0,.2,1)" });
      } catch (e) {
        continue;
      }
      var h1 = thumb && thumb.style ? parseFloat(thumb.style.height) || 0 : 0;
      if (thumb && item.thumbH && h1 && Math.abs(h1 - item.thumbH) > 1 && typeof thumb.animate === "function") {
        try {
          thumb.animate([
            { height: item.thumbH + "px" },
            { height: h1 + "px" }
          ], { duration: ms, easing: "cubic-bezier(.4,0,.2,1)" });
        } catch (e) {
        }
      }
    }
  }
  function morphToStrip(ms) {
    if (!gridMode || !state.info || !state.view) {
      return false;
    }
    var before = visibleCells();
    leaveGrid();
    flipBackToStrip(before, ms);
    return true;
  }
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
    if (d.height <= fullH - Math.max(36, (fullH - stripH) * CLOSE_RATIO)) {
      collapse(false);
    } else {
      expand();
    }
  }
  function expand() {
    if (!state.info || !state.cells.length || !state.containers) {
      return false;
    }
    captureStripHeight();
    fullH = fullHeight();
    if (collapseTimer) {
      clearTimeout(collapseTimer);
      collapseTimer = null;
    }
    restoreSlider();
    if (!gridMode) {
      morphToGrid();
    }
    var c = state.containers;
    c.classList.remove(DRAG_CLASS);
    c.style.removeProperty("background-color");
    c.style.transition = "height " + ANIM_MS + "ms cubic-bezier(.2,.9,.2,1)";
    setHeight(fullH);
    expanded = true;
    lastIndex = -1;
    chromeOff(true);
    syncExpanded(state.play, true);
    syncGrip();
    doc.addEventListener("keydown", onKeyDown, true);
    armHitProbe();
    return true;
  }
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
    cancelFollowResume();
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
    if (!stripH) {
      captureStripHeight();
    }
    c.classList.remove(DRAG_CLASS);
    c.style.transition = "height " + ANIM_MS + "ms ease-out, background-color " + FADE_MS + "ms ease-out";
    c.style.backgroundColor = "rgba(6,6,6,.86)";
    setHeight(stripH);
    morphToStrip(COLLAPSE_MS);
    var fadeBg = function() {
      if (!expanded) {
        c.style.backgroundColor = "rgba(6,6,6,0)";
      }
    };
    if (typeof global.requestAnimationFrame === "function") {
      global.requestAnimationFrame(fadeBg);
    } else {
      fadeBg();
    }
    collapseTimer = setTimeout(function() {
      collapseTimer = null;
      if (expanded) {
        return;
      }
      c.style.removeProperty("transition");
      c.style.removeProperty("height");
      c.style.removeProperty("background-color");
      c.style.removeProperty("opacity");
      restoreSlider();
      chromeOff(false);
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
  function resetExpand() {
    collapse(true);
  }
  function isExpanded() {
    return expanded;
  }
  function syncExpanded(seconds, force) {
    if (!gridMode || !state.info) {
      return -1;
    }
    layoutBand();
    var index = state.current;
    if (index < 0) {
      index = Math.min(
        state.cells.length - 1,
        Math.max(0, Math.round(seconds / state.info.interval))
      );
    }
    if (!force && index === lastIndex) {
      return index;
    }
    lastIndex = index;
    if (expanded && (force || !followOff)) {
      scrollToIndex(index, false);
    }
    return index;
  }
  var followTimer = null;
  function cancelFollowResume() {
    if (followTimer) {
      clearTimeout(followTimer);
      followTimer = null;
    }
  }
  function armFollowResume() {
    cancelFollowResume();
    followTimer = setTimeout(function() {
      followTimer = null;
      if (!gridMode || !expanded) {
        return;
      }
      followOff = false;
      lastIndex = -1;
      syncExpanded(state.play, true);
    }, BROWSE_HOLD_MS);
  }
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
  var lastScrollDist = Infinity;
  function onGridScroll() {
    if (!gridMode || !expanded) {
      return;
    }
    layoutBand();
    var v = state.view;
    if (!v) {
      return;
    }
    var dist = Math.abs(v.scrollTop - scrollTarget);
    if (Date.now() < selfScrollUntil) {
      lastScrollDist = dist;
      return;
    }
    if (lastScrollDist !== Infinity && dist < lastScrollDist - 0.5) {
      lastScrollDist = dist;
      return;
    }
    lastScrollDist = dist;
    if (dist > 8) {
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
    view.addEventListener("wheel", onGridUserGesture, { passive: true });
    view.addEventListener("touchmove", onGridUserGesture, { passive: true });
    view.addEventListener("pointerdown", onGridUserGesture);
    view.addEventListener("scroll", onGridScroll, { passive: true });
  }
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
        return;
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
      chromeOff(expanded);
      return;
    }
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
  function armHitProbe() {
    if (probeArmed) {
      return;
    }
    probeArmed = true;
    var fired = false;
    var handler = function(event) {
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
        var grip = state.panel && state.panel.querySelector ? state.panel.querySelector(".sjpPtlGrip") : null;
        var gr = grip ? grip.getBoundingClientRect() : null;
        var c = state.containers;
        var cr = c ? c.getBoundingClientRect() : null;
        var hit = doc.elementFromPoint ? doc.elementFromPoint(t.clientX, t.clientY) : null;
        var name = "none";
        if (hit) {
          name = hit.className && typeof hit.className === "string" ? hit.className.replace(/[^a-zA-Z]/g, "").slice(0, 18) : String(hit.tagName || "").toLowerCase();
        }
        var inGrip = gr && t.clientX >= gr.left && t.clientX <= gr.right && t.clientY >= gr.top && t.clientY <= gr.bottom ? 1 : 0;
        var parts = [
          BUILD,
          "hit",
          inGrip,
          Math.round(t.clientX),
          Math.round(t.clientY),
          cr ? Math.round(cr.top) : -1,
          cr ? Math.round(cr.height) : -1,
          gr ? Math.round(gr.top) : -1,
          gr ? Math.round(gr.height) : -1,
          expanded ? 1 : 0,
          name
        ];
        var img = new global.Image();
        img.src = probeUrl(parts);
      } catch (e) {
      }
    };
    doc.addEventListener("touchstart", handler, true);
  }
  function isGridMode() {
    return gridMode;
  }
  function expandDebug() {
    return {
      expanded,
      grid: gridMode,
      cols: gridGeo.cols,
      cellW: gridGeo.cellW,
      cellH: gridGeo.cellH,
      rows: gridGeo.rows,
      stripH,
      fullH,
      top: scrollTarget,
      scrollTop: state.view ? Math.round(state.view.scrollTop || 0) : 0,
      follow: !followOff
    };
  }

  // src/preview-timeline/75-loop.js
  function onFrame(ts) {
    state.raf = global.requestAnimationFrame(onFrame);
    if (!state.open || !state.info || !state.view) {
      state.lastFrame = 0;
      return;
    }
    var now = ts || (global.performance ? performance.now() : Date.now());
    var dt = state.lastFrame ? Math.min(0.25, (now - state.lastFrame) / 1e3) : 0;
    state.lastFrame = now;
    var src = timeSource(now);
    if (state.seekHold) {
      if (now - state.seekHold.at > SEEK_HOLD_MS || src && Math.abs(src.sec - state.seekHold.to) <= Math.max(1, RESYNC_LIMIT)) {
        state.seekHold = null;
      }
    }
    if (state.seekHold) {
      state.play = state.seekHold.to;
    } else if (src) {
      if (src.paused) {
        state.play = src.sec;
      } else {
        state.play += dt * src.rate;
        var err = src.sec - state.play;
        if (Math.abs(err) > RESYNC_LIMIT) {
          state.play = src.sec;
        } else {
          state.play += err * Math.min(1, dt * 3);
        }
      }
    } else if (!state.dragging && !state.browsing) {
      state.play = state.shown;
    }
    if (state.dragging || state.browsing) {
      state.settle = null;
      state.shown = secondsForTranslate(state.translate);
    } else if (state.settle) {
      var st = state.settle;
      var target = st.to == null ? state.play : st.to;
      var t = Math.max(0, Math.min(1, (now - st.start) / st.dur));
      var e = t * t * (3 - 2 * t);
      state.shown = st.from + (target - st.from) * e;
      if (t >= 1) {
        state.shown = target;
        state.settle = null;
      }
    } else {
      state.shown = state.play;
    }
    var v = usableVideo();
    if (v) {
      state.duration = v.duration;
    } else if (state.pm && typeof state.pm.duration === "function") {
      try {
        var dTicks = state.pm.duration();
        if (dTicks > 0) {
          state.duration = dTicks / 1e7;
        }
      } catch (e2) {
      }
    }
    if (!state.dragging && !isGridMode()) {
      applyTranslate(translateFor(state.shown));
    }
    updateHighlight(state.play);
    syncExpanded(state.play);
    if (!state.dragging && !state.browsing) {
      state.lastSeconds = state.shown;
    }
  }
  function timeSource(now) {
    var video = usableVideo();
    if (video) {
      var vp = video.playbackRate > 0 ? video.playbackRate : 1;
      return { sec: video.currentTime, paused: video.paused, rate: vp };
    }
    var pm = state.pm;
    if (!pm || typeof pm.currentTime !== "function") {
      return null;
    }
    var ticks = 0;
    try {
      ticks = pm.currentTime() || 0;
    } catch (e) {
      return null;
    }
    var sec = ticks > 0 ? ticks / 1e7 : 0;
    var paused = playerPaused(pm);
    if (sec !== state.natSec) {
      state.natSec = sec;
      state.natAt = now;
    }
    if (paused || !state.natAt) {
      return { sec, paused: true, rate: 1 };
    }
    if (now - state.natAt > 1500) {
      return { sec, paused: true, rate: 1 };
    }
    var elapsed = Math.min(1.4, (now - state.natAt) / 1e3);
    return { sec: sec + elapsed, paused: false, rate: 1 };
  }
  function startLoop() {
    if (state.raf) {
      return;
    }
    state.lastFrame = 0;
    state.raf = global.requestAnimationFrame(onFrame);
  }
  function stopLoop() {
    if (state.raf) {
      global.cancelAnimationFrame(state.raf);
      state.raf = null;
    }
    state.lastFrame = 0;
  }

  // src/preview-timeline/50-osd.js
  function findOsd() {
    var list = doc.querySelectorAll(".videoOsdBottom");
    var fallback = null;
    for (var i = 0; i < list.length; i++) {
      var node = list[i];
      var view = node.parentElement;
      if (view && view.classList && (view.classList.contains("hide") || view.classList.contains("page-hidden"))) {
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
          evs[i],
          state.boundOsdHandler,
          { passive: true }
        );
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

  // src/preview-timeline/55-tabbar.js
  var TAB_ANIM_SIZE = "1.5%";
  var TAB_ANIM_MS = 350;
  var TAB_ANIM_EASE = "cubic-bezier(0.1, 0.9, 0.2, 1)";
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
    }
  }
  function animateTargetPanel(event) {
    if (!tabAnimationEnabled()) {
      return;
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
    var run = function() {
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
        animatePanel(panel, true);
      }
    };
    if (typeof global.requestAnimationFrame === "function") {
      global.requestAnimationFrame(run);
    } else {
      run();
    }
  }
  var BAR_SELECTOR = ".emby-tabs-selected-background";
  var BAR_SLIDE_MS = 460;
  var barLocked = false;
  var barPadPx = 0;
  function selectionBar() {
    return state.slider ? state.slider.querySelector(BAR_SELECTOR) : null;
  }
  function supportsAnchoring() {
    try {
      return !!(global.CSS && global.CSS.supports && global.CSS.supports("position-anchor", "--emby-tab-button-active"));
    } catch (e) {
      return false;
    }
  }
  function activeNativeButton() {
    return state.slider ? state.slider.querySelector(".emby-tab-button-active") : null;
  }
  function barPad(btn) {
    if (barPadPx > 0) {
      return barPadPx;
    }
    var fs = 0;
    try {
      fs = parseFloat(global.getComputedStyle(btn).fontSize) || 0;
    } catch (e) {
      fs = 0;
    }
    return (fs || 16) * 0.75;
  }
  function lockBar(bar) {
    if (bar.classList) {
      bar.classList.remove("hide");
    }
    var rect = bar.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      return false;
    }
    var ref = activeNativeButton();
    if (ref && typeof ref.getBoundingClientRect === "function") {
      var refRect = ref.getBoundingClientRect();
      if (refRect.width > 0 && rect.width > refRect.width) {
        barPadPx = (rect.width - refRect.width) / 2;
      }
    }
    var ref = bar.offsetParent ? bar.offsetParent.getBoundingClientRect() : { left: 0, top: 0 };
    bar.style.setProperty("padding", "0", "important");
    bar.style.setProperty("margin", "0", "important");
    bar.style.setProperty("box-sizing", "border-box", "important");
    bar.style.left = rect.left - ref.left + "px";
    bar.style.top = rect.top - ref.top + "px";
    bar.style.width = rect.width + "px";
    bar.style.height = rect.height + "px";
    void bar.offsetWidth;
    return true;
  }
  function moveBarTo(bar, btn) {
    var pad = barPad(btn);
    bar.style.left = btn.offsetLeft - pad + "px";
    bar.style.top = btn.offsetTop + "px";
    bar.style.width = btn.offsetWidth + pad * 2 + "px";
    bar.style.height = btn.offsetHeight + "px";
  }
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
  function lockSelectionBar() {
    var bar = selectionBar();
    if (!bar || !lockBar(bar)) {
      return null;
    }
    barLocked = true;
    return bar;
  }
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
    var run = function() {
      if (!bar.parentNode) {
        return;
      }
      moveBarTo(bar, btn);
    };
    if (typeof global.requestAnimationFrame === "function") {
      global.requestAnimationFrame(run);
    } else {
      setTimeout(run, 16);
    }
  }
  function releaseBar(immediate) {
    barLocked = false;
    var bar = selectionBar();
    if (!bar) {
      return;
    }
    var done = function() {
      if (!bar.parentNode || bar !== selectionBar()) {
        return;
      }
      if (!immediate && (state.open || barLocked)) {
        return;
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
      setTimeout(function() {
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
  function syncBar() {
    var bar = selectionBar();
    if (bar && barLocked && state.btn) {
      moveBarTo(bar, state.btn);
    }
  }
  function probe(tag) {
    try {
      var bar = selectionBar();
      var btn = state.btn;
      var bw = bar ? Math.round(bar.getBoundingClientRect().width) : -1;
      var tw = btn ? Math.round(btn.offsetWidth) : -1;
      var tr = "na";
      if (bar) {
        try {
          tr = (global.getComputedStyle(bar).transitionProperty || "none").replace(/[^a-z]/g, "").slice(0, 12);
        } catch (e) {
          tr = "err";
        }
      }
      var parts = [
        BUILD,
        tag,
        bar ? 1 : 0,
        supportsAnchoring() ? 1 : 0,
        bw,
        tw,
        Math.round(barPadPx),
        tr
      ];
      var img = new global.Image();
      img.src = probeUrl(parts);
    } catch (e) {
    }
  }
  function nativeButtonAt(index) {
    if (!state.slider || index < 0) {
      return null;
    }
    return state.slider.querySelector(
      ".emby-tab-button[data-index='" + index + "']"
    );
  }
  function makeButton() {
    var btn = el("button", "fieldItems-item " + BTN_CLASS + " hide", "预览");
    btn.type = "button";
    btn.title = "预览时间轴";
    btn.setAttribute("aria-label", "预览时间轴");
    btn.setAttribute("data-sjp-ptl", "1");
    btn.addEventListener("click", function(event) {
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
          TOUCH_EVENTS[i],
          state.boundOsdHandler,
          { passive: true }
        );
      }
    }
    for (var j = 0; j < TOUCH_EVENTS.length; j++) {
      osd.addEventListener(TOUCH_EVENTS[j], swallowTouch, { passive: true });
    }
    state.boundOsdNode = osd;
    state.boundOsdHandler = swallowTouch;
  }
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
          "transitionend",
          state.boundContainersHandler
        );
      }
      state.containers.addEventListener("transitionend", onContainersTransitionEnd);
      state.boundContainers = state.containers;
      state.boundContainersHandler = onContainersTransitionEnd;
    }
    return true;
  }
  var TAB_CLOSE_MS = 460;
  function cancelClose() {
    if (state.closeTimer) {
      clearTimeout(state.closeTimer);
      state.closeTimer = null;
    }
    state.closing = false;
  }
  function finishClose() {
    if (!state.closing || state.open) {
      return;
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
  function onBeforeTabChange(event) {
    var index = event && event.detail ? event.detail.selectedTabIndex : -1;
    if (index === TAB_INDEX) {
      return;
    }
    if (!state.open && !state.closing) {
      return;
    }
    var wasOpen = state.open;
    state.open = false;
    resetExpand();
    if (index >= 0) {
      cancelClose();
      if (state.panel) {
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
      releaseBar(true);
      if (state.containers && !state.closing) {
        state.closing = true;
        state.containers.classList.add("videoosd-tabcontainers-hidden");
        if (state.closeTimer) {
          clearTimeout(state.closeTimer);
        }
        state.closeTimer = setTimeout(function() {
          state.closeTimer = null;
          finishClose();
        }, TAB_CLOSE_MS);
      }
    } else if (wasOpen) {
      if (nativeButtonAt(index)) {
        slideBarTo(nativeButtonAt(index));
      }
      releaseBar(false);
      animateTargetPanel(event);
    }
  }
  function openTab() {
    if (!state.panel || !state.containers || !state.osd) {
      return;
    }
    cancelClose();
    resetExpand();
    var prevIndex = -1;
    if (state.slider) {
      var prevBtn = state.slider.querySelector(".emby-tab-button-active");
      if (prevBtn) {
        prevIndex = parseInt(prevBtn.getAttribute("data-index"), 10);
      }
    }
    var bar = lockSelectionBar();
    var panels = state.containers.querySelectorAll(".videoosd-tab");
    for (var i = 0; i < panels.length; i++) {
      if (panels[i] !== state.panel) {
        panels[i].classList.remove("videoosd-activetab");
      }
    }
    if (state.slider) {
      var activeButtons = state.slider.querySelectorAll(".emby-tab-button-active");
      for (var j = 0; j < activeButtons.length; j++) {
        activeButtons[j].classList.remove("emby-tab-button-active");
      }
    }
    state.containers.classList.add(OPEN_CLASS);
    state.containers.classList.remove("hide");
    void state.containers.offsetWidth;
    state.containers.classList.remove("videoosd-tabcontainers-hidden");
    state.osd.classList.add("videoosd-bottom-with-opentab");
    state.panel.classList.add("videoosd-activetab");
    state.btn.classList.add("sjpPtlActive");
    if (bar) {
      moveBarLater(bar, state.btn);
    } else {
      adoptBar(state.btn);
    }
    probe("open");
    if (prevIndex >= 0 && prevIndex !== 5 && tabAnimationEnabled()) {
      animatePanel(state.panel, TAB_INDEX < prevIndex);
    }
    if (state.tabs) {
      state.tabs.selectedTabIndex = TAB_INDEX;
    }
    state.open = true;
    exitBrowse();
    layout();
    state.shown = state.lastSeconds > 0 ? state.lastSeconds : positionTicks() / 1e7;
    state.play = state.shown;
    applyTranslate(translateFor(state.shown));
    updateHighlight(state.play);
    startLoop();
  }
  function closeTab(immediate) {
    if (!state.open && !state.closing) {
      return;
    }
    state.open = false;
    stopLoop();
    exitBrowse();
    resetExpand();
    state.settle = null;
    state.seekHold = null;
    if (state.btn) {
      state.btn.classList.remove("sjpPtlActive");
    }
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
      state.closing = true;
      state.containers.classList.add("videoosd-tabcontainers-hidden");
      if (state.closeTimer) {
        clearTimeout(state.closeTimer);
      }
      state.closeTimer = setTimeout(function() {
        state.closeTimer = null;
        finishClose();
      }, TAB_CLOSE_MS);
    }
    if (state.tabs && state.tabs.selectedTabIndex === TAB_INDEX) {
      state.tabs.selectedTabIndex = -1;
    }
  }

  // src/preview-timeline/80-pointer.js
  function stopTouchBubble(event) {
    event.stopPropagation();
  }
  function onPointerDown(event) {
    if (isGridMode()) {
      return;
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
    state.settle = null;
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
    var step = moveX - state.dragLastX;
    var dt = Math.max(1, now - state.dragLastT);
    state.dragLastX = moveX;
    state.dragLastT = now;
    if (step) {
      var v = Math.abs(step) / dt;
      state.dragSpeed = state.dragSpeed === null ? v : state.dragSpeed + (v - state.dragSpeed) * SPEED_EMA;
    }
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
    }
    state.dragPointer = null;
    if (state.view) {
      state.view.classList.remove("sjpPtlDragging");
    }
    if (!state.view || state.translate === null) {
      return;
    }
    if (state.dragMoved) {
      enterBrowse();
      return;
    }
    if (event && typeof event.clientX === "number") {
      var rect = state.view.getBoundingClientRect();
      var x = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
      exitBrowse();
      seekSeconds(secondsAtX(x));
    }
  }
  function onWheel(event) {
    if (isGridMode()) {
      return;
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
    enterBrowse();
  }

  // src/preview-timeline/60-data.js
  function parsePlaylist(text) {
    var tiles = null;
    var total = 0;
    var lines = String(text || "").split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (line.indexOf("#EXTINF:") === 0) {
        total = parseFloat(line.slice(8)) || 0;
        continue;
      }
      var m = line.match(/#EXT-X-TILES:RESOLUTION=(\d+)x(\d+),LAYOUT=(\d+)x(\d+),DURATION=([0-9.]+)/);
      if (m) {
        tiles = {
          cw: parseInt(m[1], 10),
          ch: parseInt(m[2], 10),
          cols: parseInt(m[3], 10),
          rows: parseInt(m[4], 10),
          interval: parseFloat(m[5])
        };
      }
    }
    if (!tiles || !tiles.cw || !tiles.ch || !tiles.cols || !tiles.interval) {
      return null;
    }
    var count = total > 0 ? Math.round(total / tiles.interval) : tiles.cols * tiles.rows;
    count = Math.min(count, tiles.cols * tiles.rows);
    if (count <= 0) {
      return null;
    }
    tiles.count = count;
    return tiles;
  }
  function load(itemId) {
    state.itemId = itemId;
    state.info = null;
    state.cells = [];
    state.translate = null;
    state.current = -1;
    state.lastSeconds = -1;
    state.settle = null;
    state.seekHold = null;
    exitBrowse();
    var token = ++state.token;
    if (state.panel) {
      state.panel.textContent = "";
    }
    if (state.btn) {
      state.btn.classList.add("hide");
    }
    if (state.open) {
      closeTab(true);
    }
    if (!itemId) {
      return;
    }
    var api = apiClient();
    if (!api) {
      return;
    }
    var url = withKey(api.getUrl("Videos/" + itemId + "/Trickplay/320/tiles.m3u8"));
    fetch(url, { credentials: "same-origin" }).then(function(response) {
      if (!response.ok) {
        return "";
      }
      return response.text();
    }).then(function(text) {
      if (token !== state.token) {
        return;
      }
      var info = parsePlaylist(text);
      if (!info) {
        return;
      }
      build(info, itemId);
    }).catch(function(error) {
      log("读取预览清单失败", error);
    });
  }
  function build(info, itemId) {
    resetExpand();
    state.info = info;
    state.cells = [];
    state.translate = null;
    state.current = -1;
    state.lastSeconds = -1;
    state.duration = 0;
    state.settle = null;
    state.seekHold = null;
    exitBrowse();
    var view = el("div", "sjpPtlView");
    var sliderEl = el("div", "sjpPtlSlider");
    var api = apiClient();
    var sprite = withKey(api.getUrl("Videos/" + itemId + "/Trickplay/320/0.jpg"));
    var cols = info.cols;
    var cells = [];
    for (var frame = 0; frame < info.count; frame++) {
      var cell = el("div", "sjpPtlCell");
      cell.setAttribute("data-frame", String(frame));
      var thumb = el("div", "sjpPtlThumb");
      thumb.setAttribute("data-col", String(frame % cols));
      thumb.setAttribute("data-row", String(Math.floor(frame / cols)));
      thumb.style.backgroundImage = 'url("' + sprite + '")';
      cell.appendChild(thumb);
      cell.appendChild(el("span", "sjpPtlTime", fmtTime(frame * info.interval)));
      cells.push(cell);
      sliderEl.appendChild(cell);
    }
    view.appendChild(sliderEl);
    state.view = view;
    state.sliderEl = sliderEl;
    state.cells = cells;
    bindView(view);
    view.addEventListener("pointerdown", onPointerDown);
    view.addEventListener("wheel", onWheel, { passive: false });
    view.addEventListener("touchstart", stopTouchBubble, { passive: true });
    view.addEventListener("touchmove", stopTouchBubble, { passive: true });
    view.addEventListener("touchend", stopTouchBubble, { passive: true });
    view.addEventListener("touchcancel", stopTouchBubble, { passive: true });
    var row = el("div", "sjpPtlRow");
    row.appendChild(view);
    state.panel.textContent = "";
    state.panel.appendChild(row);
    mountGrip(state.panel);
    state.panel.setAttribute("data-sjp-ptl-item", itemId);
    if (state.btn) {
      state.btn.classList.remove("hide");
    }
    showTabBar();
    layout();
    bindVideo();
    state.shown = state.lastSeconds > 0 ? state.lastSeconds : positionTicks() / 1e7;
    state.play = state.shown;
    applyTranslate(translateFor(state.shown));
    updateHighlight(state.play);
    if (state.open) {
      openTab();
    }
  }

  // src/preview-timeline/90-tick.js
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
    if (state.tabs && state.slider && state.tabs.selectedIndex && state.tabs.selectedIndex() === -1) {
      var stale = state.slider.querySelectorAll(".emby-tab-button-active");
      for (var s = 0; s < stale.length; s++) {
        stale[s].classList.remove("emby-tab-button-active");
      }
    }
    if (state.info) {
      bindVideo();
      if (state.open && state.view) {
        var hostW = state.view.clientWidth;
        if (hostW && Math.abs(hostW - (state.lastHostWidth || 0)) > 8) {
          if (isGridMode()) {
            layoutExpanded();
          } else {
            layout();
          }
          syncBar();
        }
      }
    }
  }
  function start() {
    if (global.SJPPreviewTimeline && global.SJPPreviewTimeline.destroy) {
      try {
        global.SJPPreviewTimeline.destroy();
      } catch (e) {
      }
    }
    addStyles();
    state.timer = setInterval(tick, 700);
    doc.addEventListener("viewshow", tick);
    doc.addEventListener("viewbeforeshow", tick);
    global.addEventListener("resize", function() {
      if (state.open) {
        layout();
      }
      if (isGridMode()) {
        layoutExpanded();
      }
    });
    tick();
  }

  // src/preview-timeline/main.js
  global.SJPPreviewTimeline = {
    tick,
    debug: function() {
      return {
        open: state.open,
        pm: !!state.pm,
        raf: !!state.raf,
        shown: state.shown,
        play: state.play,
        translate: state.translate,
        browsing: state.browsing,
        settling: !!state.settle,
        dragSpeed: state.dragSpeed,
        dragGain: gainForSpeed(state.dragSpeed),
        cells: state.cells.length,
        itemW: state.itemW,
        span: state.span,
        video: !!state.video,
        duration: state.duration,
        itemId: state.itemId,
        natSec: state.natSec,
        natAt: Math.round(state.natAt),
        expand: expandDebug()
      };
    },
    // 整屏网格：控制台里可以直接 SJPPreviewTimeline.grid.expand() / close()
    grid: {
      expand,
      close: collapse,
      state: expandDebug
    },
    destroy: function() {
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
  bindBand();
})();
