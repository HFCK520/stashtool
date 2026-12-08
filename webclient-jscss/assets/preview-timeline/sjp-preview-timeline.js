/*! SJP · 播放页「预览」时间轴 | 由 local-patches/jscss/src/preview-timeline 构建，勿手改本文件 | sjp-preview-timeline.js */
(() => {
  // src/preview-timeline/env.js
  var global = window;

  // src/preview-timeline/10-constants.js
  var doc = global.document;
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
      ".sjpPtlGrip{position:absolute;top:0;left:50%;width:132px;height:20px;",
      "transform:translateX(-50%);z-index:4;display:flex;align-items:flex-start;",
      "justify-content:center;cursor:grab;touch-action:none;",
      "-webkit-tap-highlight-color:transparent}",
      ".sjpPtlGripBar{display:block;width:46px;height:4px;margin-top:3px;",
      "border-radius:2px;background:rgba(255,255,255,.42);",
      "box-shadow:0 0 4px rgba(0,0,0,.55);transition:background .15s ease}",
      ".sjpPtlGrip:hover .sjpPtlGripBar{background:rgba(255,255,255,.8)}",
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
      ".sjpPtlGrid .sjpPtlThumb{opacity:.94}"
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
  var TARGET_CELL_W = 200;
  var MIN_COLS = 3;
  var MAX_COLS = 8;
  var GRID_GAP = 8;
  var GRID_ROW_GAP = 12;
  var GRID_TOP_PAD = 22;
  var GRID_SIDE_PAD = 8;
  var ANIM_MS = 240;
  var STRIP_H_FALLBACK = 154;
  var expanded = false;
  var gridMode = false;
  var stripH = 0;
  var fullH = 0;
  var drag = null;
  var collapseTimer = null;
  var gridTops = [];
  var gridGeo = { cols: 0, cellW: 0, cellH: 0, thumbH: 0, rowH: 0, rows: 0 };
  var scrollTarget = 0;
  var lastIndex = -1;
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
  function stopTouch(event) {
    event.stopPropagation();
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
    grip.title = "向上拖动或点击：整屏看缩略图";
    grip.appendChild(el("span", "sjpPtlGripBar"));
    grip.addEventListener("pointerdown", onGripDown);
    grip.addEventListener("touchstart", stopTouch, { passive: true });
    grip.addEventListener("touchmove", stopTouch, { passive: true });
    panel.appendChild(grip);
    return grip;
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
      moved: false,
      from,
      height: from
    };
    enterGrid();
    var c = state.containers;
    c.classList.add(DRAG_CLASS);
    c.style.transition = "none";
    setHeight(from);
    var grip = event.currentTarget;
    try {
      grip.setPointerCapture(event.pointerId);
    } catch (e) {
    }
    grip.addEventListener("pointermove", onGripMove);
    grip.addEventListener("pointerup", onGripUp);
    grip.addEventListener("pointercancel", onGripUp);
  }
  function onGripMove(event) {
    if (!drag || event.pointerId !== drag.id) {
      return;
    }
    var dy = event.clientY - drag.y0;
    if (Math.abs(dy) > 6) {
      drag.moved = true;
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
    var grip = event && event.currentTarget;
    if (grip) {
      grip.removeEventListener("pointermove", onGripMove);
      grip.removeEventListener("pointerup", onGripUp);
      grip.removeEventListener("pointercancel", onGripUp);
      try {
        grip.releasePointerCapture(d.id);
      } catch (e) {
      }
    }
    var passed = d.height >= stripH + (fullH - stripH) * 0.35;
    if (event && typeof event.clientY === "number" && d.moved) {
      var dy = event.clientY - d.y0;
      passed = Math.max(stripH, Math.min(fullH, d.from - dy)) >= stripH + (fullH - stripH) * 0.35;
    }
    if (!d.moved || passed) {
      expand();
    } else {
      collapse(false);
    }
  }
  function enterGrid() {
    if (!state.containers) {
      return;
    }
    gridMode = true;
    lastIndex = -1;
    state.containers.classList.add(GRID_CLASS);
    layoutExpanded();
  }
  function leaveGrid() {
    gridMode = false;
    lastIndex = -1;
    gridTops = [];
    gridGeo = { cols: 0, cellW: 0, cellH: 0, thumbH: 0, rowH: 0, rows: 0 };
    scrollTarget = 0;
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
    var bgW = Math.round(info.cols * info.cw * scale);
    var bgH = Math.round(info.rows * info.ch * scale);
    gridGeo = { cols, cellW, cellH, thumbH, rowH, rows };
    gridTops = [];
    if (state.sliderEl) {
      state.sliderEl.style.transform = "none";
      state.sliderEl.style.width = "100%";
      state.sliderEl.style.height = rows * rowH + GRID_TOP_PAD + "px";
    }
    view.style.overflowY = "auto";
    view.style.overflowX = "hidden";
    for (var i = 0; i < state.cells.length; i++) {
      var cell = state.cells[i];
      var thumb = cell.firstChild;
      var top = GRID_TOP_PAD + Math.floor(i / cols) * rowH;
      cell.style.left = GRID_SIDE_PAD + i % cols * (cellW + GRID_GAP) + "px";
      cell.style.top = top + "px";
      cell.style.transform = "none";
      cell.style.width = cellW + "px";
      if (thumb && thumb.style) {
        thumb.style.height = thumbH + "px";
        thumb.style.backgroundSize = bgW + "px " + bgH + "px";
        thumb.style.backgroundPosition = -(i % info.cols) * cellW + "px " + -Math.floor(i / info.cols) * thumbH + "px";
      }
      gridTops.push(top);
    }
    if (lastIndex >= 0) {
      scrollToIndex(lastIndex, true);
    }
  }
  function scrollToIndex(index, instant) {
    var view = state.view;
    if (!view || !gridTops.length || index < 0) {
      return 0;
    }
    var viewH = view.clientHeight || 0;
    var top = gridTops[index] - Math.max(0, (viewH - gridGeo.cellH) / 2);
    if (index < gridGeo.cols) {
      top = 0;
    }
    var contentH = gridGeo.rows * gridGeo.rowH + GRID_TOP_PAD;
    var max = Math.max(0, contentH - viewH);
    top = Math.max(0, Math.min(max, top));
    scrollTarget = Math.round(top);
    try {
      if (typeof view.scrollTo === "function") {
        view.scrollTo({ top, behavior: instant ? "auto" : "smooth" });
      } else {
        view.scrollTop = top;
      }
    } catch (e) {
      view.scrollTop = top;
    }
    return scrollTarget;
  }
  function expand() {
    if (!state.info || !state.cells.length || !state.containers) {
      return false;
    }
    captureStripHeight();
    fullH = fullHeight();
    enterGrid();
    var c = state.containers;
    c.classList.remove(DRAG_CLASS);
    c.style.transition = "height " + ANIM_MS + "ms cubic-bezier(.2,.9,.2,1)";
    setHeight(fullH);
    expanded = true;
    lastIndex = -1;
    syncExpanded(state.play, true);
    doc.addEventListener("keydown", onKeyDown, true);
    return true;
  }
  function collapse(immediate) {
    var c = state.containers;
    var was = expanded || gridMode;
    expanded = false;
    lastIndex = -1;
    scrollTarget = 0;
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
      }
      if (gridMode) {
        leaveGrid();
      }
      return;
    }
    if (immediate) {
      c.classList.remove(DRAG_CLASS);
      c.style.removeProperty("transition");
      c.style.removeProperty("height");
      leaveGrid();
      return;
    }
    if (!stripH) {
      captureStripHeight();
    }
    c.classList.remove(DRAG_CLASS);
    c.style.transition = "height " + ANIM_MS + "ms ease-out";
    setHeight(stripH);
    collapseTimer = setTimeout(function() {
      collapseTimer = null;
      if (expanded) {
        return;
      }
      c.style.removeProperty("transition");
      c.style.removeProperty("height");
      leaveGrid();
    }, ANIM_MS + 40);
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
    if (expanded) {
      scrollToIndex(index, false);
    }
    return index;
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
    seekSeconds(frame * state.info.interval);
  }
  function bindView(view) {
    if (!view) {
      return;
    }
    view.addEventListener("click", onGridClick);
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
      top: scrollTarget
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
        tag,
        bar ? 1 : 0,
        supportsAnchoring() ? 1 : 0,
        bw,
        tw,
        Math.round(barPadPx),
        tr
      ];
      var img = new global.Image();
      img.src = "/web/__ptl_" + parts.join("_") + ".gif?t=" + Date.now();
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
    var sprite = api.getUrl("Videos/" + itemId + "/Trickplay/320/0.jpg");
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
})();
