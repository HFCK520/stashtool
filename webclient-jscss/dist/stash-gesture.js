/*! Stash 客户端 · 播放手势 | 由 webclient-jscss/src/stash-gesture 构建，勿手改本文件 | stash-gesture.js */
(() => {
  // src/stash-gesture/env.js
  var global = window;
  var doc = global.document;

  // src/stash-gesture/10-constants.js
  var BUILD = "sg2";
  var HINT_ID = "stashGestureHint";
  var STYLE_ID = "stashGestureStyle";
  var MULTIPLY_ID = "stashGestureMultiply";
  var LONG_PRESS_MS = 700;
  var TICKS_PER_SEC = 1e7;
  var SEEK_RATIO = 0.2;
  var SEEK_MIN_SEC = 60;
  var SEEK_MAX_SEC = 900;
  var EDGE_BAND = 0.9;
  var EDGE_DWELL_MS = 400;
  var EDGE_RATE = 0.2;
  var EDGE_TICK_MS = 60;
  var SEEK_GAIN_SLOW = 0.7;
  var SEEK_GAIN_FAST = 3;
  var SEEK_SPEED_SLOW = 0.15;
  var SEEK_SPEED_FAST = 0.9;
  var SEEK_SPEED_EMA = 0.45;
  var SEEK_STEP_MIN_MS = 12;
  var SWIPE_START = 20;
  var VERTICAL_START = 60;
  var state = {
    // 生命周期
    starting: false,
    installed: false,
    pm: null,
    pmLoading: false,
    vm: null,
    vmLoading: false,
    // 手势现场
    active: false,
    startX: 0,
    startY: 0,
    baseRate: 1,
    baseVolume: 50,
    baseBrightness: 50,
    baseTicks: 0,
    mode: null,
    longPressTimer: null,
    durationTicks: 0,
    basePct: 0,
    targetPct: null,
    // seek 用：片长（秒）、一屏跨度（秒）、手势累计秒数（含动态增益）、
    //          边缘续拖累加、上一段位移的坐标/时间与平滑速度
    durationSec: 0,
    perScreenSec: 0,
    dragSec: 0,
    extraSec: 0,
    dragLastX: 0,
    dragLastT: 0,
    dragSpeed: 0,
    edgeDir: 0,
    edgeSince: 0,
    edgeTimer: null,
    edgeLastTick: 0
  };
  function log(msg) {
    try {
      console.log("[stashgesture] " + msg);
    } catch (e) {
    }
  }

  // src/stash-gesture/20-modules.js
  var PM_PATH = "./modules/common/playback/playbackmanager.js";
  var VM_PATH = "./modules/viewmanager/viewmanager.js";
  var LM_PATH = "./modules/layoutmanager.js";
  function importModule(path) {
    var emby = global.Emby;
    if (!emby || typeof emby.importModule !== "function") return null;
    try {
      return emby.importModule(path);
    } catch (e) {
      log("importModule threw: " + path + " " + e);
      return null;
    }
  }
  function whenReady(cb, tries) {
    var left = typeof tries === "number" ? tries : 20;
    if (global.Emby && typeof global.Emby.importModule === "function") {
      cb(true);
      return;
    }
    if (left <= 0) {
      cb(false);
      return;
    }
    setTimeout(function() {
      whenReady(cb, left - 1);
    }, 300);
  }
  function loadLayout(cb) {
    var p = importModule(LM_PATH);
    if (!p || typeof p.then !== "function") {
      cb(false);
      return;
    }
    p.then(function(lm) {
      cb(!!(lm && lm.tv));
    }, function(e) {
      log("layoutmanager load failed: " + e);
      cb(false);
    });
  }
  function loadViewManager() {
    if (state.vm || state.vmLoading) return;
    state.vmLoading = true;
    var p = importModule(VM_PATH);
    if (!p || typeof p.then !== "function") return;
    p.then(function(vm) {
      state.vm = vm && vm.default ? vm.default : vm;
    }, function(e) {
      log("viewmanager load failed: " + e);
    });
  }
  function loadPlaybackManager(cb) {
    if (state.pm) {
      cb(state.pm);
      return;
    }
    if (state.pmLoading) return;
    state.pmLoading = true;
    var p = importModule(PM_PATH);
    if (!p || typeof p.then !== "function") return;
    p.then(function(pm) {
      state.pm = pm && pm.default ? pm.default : pm;
      state.pmLoading = false;
      cb(state.pm);
    }, function(e) {
      state.pmLoading = false;
      log("playbackmanager load failed: " + e);
    });
  }
  function currentPlayer() {
    try {
      return state.pm ? state.pm.getCurrentPlayer() : null;
    } catch (e) {
      return null;
    }
  }
  function usable() {
    var p = currentPlayer();
    if (!p || !p.isLocalPlayer) return false;
    try {
      return !!state.pm.isPlayingVideo(p);
    } catch (e) {
      return false;
    }
  }
  function volumeOf(p) {
    try {
      var v = state.pm.getVolume(p);
      return typeof v === "number" ? v : 50;
    } catch (e) {
      return 50;
    }
  }
  function brightnessOf(p) {
    try {
      var v = state.pm.getBrightness(p);
      return typeof v === "number" ? v : 50;
    } catch (e) {
      return 50;
    }
  }

  // src/stash-gesture/40-osd.js
  function positionSlider() {
    try {
      var el = doc.querySelector(".videoOsdPositionSlider");
      return el && typeof el.beginEditing === "function" ? el : null;
    } catch (e) {
      return null;
    }
  }
  function showNativeOsd() {
    try {
      if (state.vm && typeof state.vm.currentViewController === "function") {
        var controller = state.vm.currentViewController();
        if (controller && typeof controller.showOsd === "function") {
          controller.showOsd();
          return;
        }
      }
    } catch (e) {
    }
    try {
      var bottom = doc.querySelector(".videoOsdBottom");
      if (bottom) bottom.classList.remove("hide", "videoOsdBottom-hidden");
    } catch (e) {
    }
  }
  function previewPanelOpen() {
    try {
      return !!doc.querySelector(".sjpPtlOpen");
    } catch (e) {
      return false;
    }
  }
  function onOsdControl(target) {
    var el = target;
    while (el && el !== doc.body) {
      if (el.classList) {
        if (el.classList.contains("sliderContainer")) return true;
        if (el.classList.contains("sjpPtlPanel") || el.classList.contains("sjpPtlTab")) return true;
      }
      var tag = (el.tagName || "").toLowerCase();
      if (tag === "input" || tag === "button" || tag === "a") return true;
      el = el.parentNode;
    }
    return false;
  }
  var MULTIPLY_CSS = [
    "#" + MULTIPLY_ID + "{position:fixed;left:50%;top:6%;transform:translateX(-50%);",
    "z-index:2147483646;pointer-events:none;text-align:center;display:none}",
    "#" + MULTIPLY_ID + ".show{display:block}",
    "#" + MULTIPLY_ID + '::before{content:"▶▶▶";background:linear-gradient(90deg,#fff,#fff0,#fff0);',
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
    } catch (e) {
    }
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
  var hideTimer = null;
  function hintElement() {
    var el = doc.getElementById(HINT_ID);
    if (el) return el;
    el = doc.createElement("div");
    el.id = HINT_ID;
    el.style.cssText = [
      "position:fixed",
      "left:50%",
      "top:12%",
      "transform:translateX(-50%)",
      "padding:10px 22px",
      "border-radius:20px",
      "background:rgba(0,0,0,.65)",
      "color:#fff",
      "font-size:22px",
      "font-family:sans-serif",
      "z-index:2147483647",
      "pointer-events:none",
      "opacity:0",
      "transition:opacity .15s"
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
      hideTimer = setTimeout(function() {
        el.style.opacity = "0";
      }, 900);
    } catch (e) {
    }
  }

  // src/stash-gesture/30-seek.js
  function seekSecondsPerScreen(durationSec) {
    if (!durationSec || !isFinite(durationSec)) return SEEK_MIN_SEC;
    return Math.max(SEEK_MIN_SEC, Math.min(SEEK_MAX_SEC, durationSec * SEEK_RATIO));
  }
  function seekGainForSpeed(speed) {
    if (!(speed > 0)) return SEEK_GAIN_SLOW;
    var t = (speed - SEEK_SPEED_SLOW) / (SEEK_SPEED_FAST - SEEK_SPEED_SLOW);
    t = Math.max(0, Math.min(1, t));
    t = t * t * (3 - 2 * t);
    return SEEK_GAIN_SLOW + (SEEK_GAIN_FAST - SEEK_GAIN_SLOW) * t;
  }
  function seekByStep(stepPx, dtMs) {
    if (!state.perScreenSec || !stepPx) return;
    var w = window.innerWidth || 1;
    var dt = dtMs > SEEK_STEP_MIN_MS ? dtMs : SEEK_STEP_MIN_MS;
    var v = Math.abs(stepPx) / dt;
    state.dragSpeed = state.dragSpeed ? state.dragSpeed + (v - state.dragSpeed) * SEEK_SPEED_EMA : v;
    state.dragSec += stepPx / w * state.perScreenSec * seekGainForSpeed(state.dragSpeed);
  }
  function applySeek() {
    var slider = positionSlider();
    if (!slider || !state.durationSec) return false;
    var fromDrag = state.dragSec;
    var maxOffset = (100 - state.basePct) / 100 * state.durationSec;
    var minOffset = -state.basePct / 100 * state.durationSec;
    var offsetSec = fromDrag + state.extraSec;
    if (offsetSec > maxOffset) offsetSec = maxOffset;
    else if (offsetSec < minOffset) offsetSec = minOffset;
    state.extraSec = offsetSec - fromDrag;
    state.targetPct = state.basePct + offsetSec / state.durationSec * 100;
    slider.beginEditing(state.targetPct);
    return true;
  }
  function stopEdgeTimer() {
    if (state.edgeTimer) {
      clearInterval(state.edgeTimer);
      state.edgeTimer = null;
    }
    state.edgeDir = 0;
    state.edgeSince = 0;
  }
  function startEdgeTimer() {
    if (state.edgeTimer) return;
    state.edgeLastTick = Date.now();
    state.edgeTimer = setInterval(function() {
      if (!state.active || state.mode !== "seek" || !state.edgeDir) {
        stopEdgeTimer();
        return;
      }
      var now = Date.now();
      if (now - state.edgeSince < EDGE_DWELL_MS) {
        state.edgeLastTick = now;
        return;
      }
      var dt = Math.min(0.5, (now - state.edgeLastTick) / 1e3);
      state.edgeLastTick = now;
      state.extraSec += state.edgeDir * state.perScreenSec * EDGE_RATE * dt;
      applySeek();
    }, EDGE_TICK_MS);
  }
  function updateEdge(clientX) {
    var w = window.innerWidth || 1;
    var dir = clientX >= w * EDGE_BAND ? 1 : clientX <= w * (1 - EDGE_BAND) ? -1 : 0;
    if (dir === state.edgeDir) return;
    stopEdgeTimer();
    if (!dir) return;
    state.edgeDir = dir;
    state.edgeSince = Date.now();
    startEdgeTimer();
  }

  // src/stash-gesture/50-touch.js
  function vibrate(ms) {
    try {
      if (window.navigator && window.navigator.vibrate) window.navigator.vibrate(ms);
    } catch (e) {
    }
  }
  function onTouchStart(e) {
    if (!e || e.touches.length !== 1) return;
    if (!usable()) return;
    if (previewPanelOpen()) return;
    if (onOsdControl(e.target)) return;
    var p = currentPlayer();
    var t = e.touches[0];
    state.active = true;
    state.startX = t.clientX;
    state.startY = t.clientY;
    state.mode = null;
    state.baseRate = 1;
    state.baseVolume = volumeOf(p);
    state.baseBrightness = brightnessOf(p);
    state.targetPct = null;
    try {
      state.baseTicks = state.pm.getCurrentTicks(p) || 0;
      state.durationTicks = state.pm.duration(p) || 0;
    } catch (err) {
      state.baseTicks = 0;
      state.durationTicks = 0;
    }
    state.basePct = state.durationTicks ? Math.max(0, Math.min(100, state.baseTicks / state.durationTicks * 100)) : 0;
    state.durationSec = state.durationTicks / TICKS_PER_SEC;
    state.perScreenSec = seekSecondsPerScreen(state.durationSec);
    state.extraSec = 0;
    state.dragSec = 0;
    state.dragSpeed = 0;
    state.dragLastX = t.clientX;
    state.dragLastT = Date.now();
    stopEdgeTimer();
    try {
      state.baseRate = state.pm.getPlaybackRate(p) || 1;
    } catch (err) {
    }
    if (state.longPressTimer) clearTimeout(state.longPressTimer);
    state.longPressTimer = setTimeout(function() {
      if (!state.active || state.mode) return;
      state.mode = "rate";
      vibrate(15);
      try {
        state.pm.setPlaybackRate(state.baseRate * 2, p);
      } catch (err) {
      }
      setMultiply(true);
    }, LONG_PRESS_MS);
  }
  function onTouchMove(e) {
    if (!state.active || !e || e.touches.length !== 1) return;
    if (state.mode === "rate") return;
    var p = currentPlayer();
    if (!p) return;
    var t = e.touches[0];
    var dx = t.clientX - state.startX;
    var dy = t.clientY - state.startY;
    var w = window.innerWidth;
    var h = window.innerHeight;
    if (!state.mode) {
      if (state.durationTicks && positionSlider() && Math.abs(dx) > SWIPE_START && Math.abs(dx) > Math.abs(dy) * 1.2) {
        state.mode = "seek";
        showNativeOsd();
        log("seek start basePct=" + state.basePct.toFixed(2) + " dur=" + state.durationTicks);
        if (state.longPressTimer) {
          clearTimeout(state.longPressTimer);
          state.longPressTimer = null;
        }
      } else if (Math.abs(dy) > VERTICAL_START && Math.abs(dy) > Math.abs(dx) * 1.2) {
        state.mode = state.startX > w / 2 ? "volume" : "bright";
        if (state.longPressTimer) {
          clearTimeout(state.longPressTimer);
          state.longPressTimer = null;
        }
      }
    }
    if (state.mode === "seek") {
      if (!state.durationSec) return;
      var now = Date.now();
      var step = t.clientX - state.dragLastX;
      var dt = now - state.dragLastT;
      state.dragLastX = t.clientX;
      state.dragLastT = now;
      if (step) seekByStep(step, dt);
      if (!applySeek()) {
        log("seek skipped: slider missing dur=" + state.durationTicks);
        return;
      }
      updateEdge(t.clientX);
    } else if (state.mode === "volume") {
      var vol = state.baseVolume - dy / h * 120;
      vol = Math.max(0, Math.min(100, vol));
      try {
        state.pm.setVolume(Math.round(vol), p);
      } catch (err) {
      }
      showHint("音量 " + Math.round(vol) + "%");
    } else if (state.mode === "bright") {
      var br = state.baseBrightness - dy / h * 120;
      br = Math.max(0, Math.min(100, br));
      try {
        state.pm.setBrightness(Math.round(br), p);
      } catch (err) {
      }
      showHint("亮度 " + Math.round(br) + "%");
    }
  }
  function onTouchEnd() {
    if (!state.active) return;
    var p = currentPlayer();
    stopEdgeTimer();
    if (state.longPressTimer) {
      clearTimeout(state.longPressTimer);
      state.longPressTimer = null;
    }
    if (state.mode === "rate" && p) {
      try {
        state.pm.setPlaybackRate(state.baseRate, p);
      } catch (err) {
      }
      setMultiply(false);
    } else if (state.mode === "seek") {
      var slider = positionSlider();
      if (slider && state.targetPct !== null && Math.abs(state.targetPct - state.basePct) >= 0.05) {
        slider.setValue(state.targetPct);
        slider.endEditing(true, state.targetPct);
        vibrate(10);
      } else if (slider && slider.dragging) {
        slider.cancelEditing();
      }
    }
    state.active = false;
    state.mode = null;
    state.targetPct = null;
  }

  // src/stash-gesture/main.js
  function install() {
    if (state.installed) return;
    state.installed = true;
    doc.addEventListener("touchstart", onTouchStart, { passive: true });
    doc.addEventListener("touchmove", onTouchMove, { passive: true });
    doc.addEventListener("touchend", onTouchEnd, { passive: true });
    doc.addEventListener("touchcancel", onTouchEnd, { passive: true });
    global.__stashGesture = { build: BUILD, version: 1 };
    log("installed " + BUILD);
  }
  function boot() {
    if (state.starting || state.installed) return;
    if (global.__stashGesture && global.__stashGesture.version) return;
    if (typeof navigator !== "undefined" && navigator.maxTouchPoints === 0) {
      return;
    }
    state.starting = true;
    whenReady(function(ok) {
      if (!ok) {
        state.starting = false;
        log("Emby.importModule unavailable, skip");
        return;
      }
      loadLayout(function(isTv) {
        if (isTv) {
          state.starting = false;
          log("tv layout, skip");
          return;
        }
        loadViewManager();
        loadPlaybackManager(function(pm) {
          if (!pm) {
            state.starting = false;
            return;
          }
          install();
        });
      });
    });
  }
  boot();
})();
