define(["playbackManager", "layoutManager"], function (playbackManager, layoutManager) {
    "use strict";

    // Stash 客户端手势：长按 2x / 全屏横拖 seek（驱动原生 OSD 进度条）/ 右半屏音量 / 左半屏亮度
    if (layoutManager.tv) {
        return function () {};
    }

    var HINT_ID = "stashGestureHint";
    var LONG_PRESS_MS = 700;
    // 单位：内部 ticks 是 .NET TimeSpan，1 秒 = 1e7 ticks（三条独立证据）
    //   osdcontroller.getStep = 1e7 / runtimeTicks * 100  → 每 1 秒占滑块的百分比
    //   osdcontroller 把 positionTicks / 1e4 当毫秒用（→ 1e7/秒）
    //   playbackmanager.getCurrentTicks = 1e4 × player.currentTime()（本地播放器返毫秒）
    // ⚠️ 曾经写成 1e4（把 ticks 当毫秒）：满屏只换算 0.0015%，进度条看着不动也提交不了 seek。
    var TICKS_PER_SEC = 10000000;

    // 横划跨度随片长走：一屏 ≈ 片长的 1/5（5 屏覆盖全片），上下钳制保住手感与精度。
    //   下限 60s：几分钟的短片也要能细调；上限 900s：再大每像素就超过 0.5s，微调不准。
    var SEEK_RATIO = 0.2;
    var SEEK_MIN_SEC = 60;
    var SEEK_MAX_SEC = 900;

    // 边缘续拖：手指顶到屏幕左右边缘（外 10%）按住不动，超过 400ms 后按 1.5 倍一屏跨度/秒继续推进
    var EDGE_BAND = 0.9;          // clientX ≥ 0.9w 或 ≤ 0.1w 算顶到边缘
    var EDGE_DWELL_MS = 400;
    var EDGE_RATE = 1.5;          // 每秒推进多少个「一屏跨度」
    var EDGE_TICK_MS = 60;

    var SWIPE_START = 20;
    var VERTICAL_START = 60;

    var state = {
        active: false,
        startX: 0, startY: 0,
        baseRate: 1, baseVolume: 50, baseBrightness: 50, baseTicks: 0,
        mode: null,
        longPressTimer: null,
        durationTicks: 0,
        basePct: 0,
        targetPct: null,
        // seek 用：片长（秒）、一屏跨度（秒）、纯位移之外的累计秒数（边缘续拖累加）
        durationSec: 0, perScreenSec: 0, extraSec: 0, lastDx: 0,
        edgeDir: 0, edgeSince: 0, edgeTimer: null, edgeLastTick: 0
    };

    function currentPlayer() {
        try {
            return playbackManager.getCurrentPlayer();
        } catch (e) {
            return null;
        }
    }

    function usable() {
        var p = currentPlayer();
        if (!p || !p.isLocalPlayer) return false;
        try {
            if (!playbackManager.isPlayingVideo(p)) return false;
        } catch (e) {
            return false;
        }
        return true;
    }

    // 原生 OSD 进度条（emby-slider）：0-100 百分比，带 dragging / beginEditing / endEditing
    function positionSlider() {
        try {
            var el = document.querySelector(".videoOsdPositionSlider");
            return el && typeof el.beginEditing === "function" ? el : null;
        } catch (e) {
            return null;
        }
    }

    // 一屏横划走多少秒：随片长 1/5，夹在 [60s, 900s]
    function seekSecondsPerScreen(durationSec) {
        if (!durationSec || !isFinite(durationSec)) return SEEK_MIN_SEC;
        return Math.max(SEEK_MIN_SEC, Math.min(SEEK_MAX_SEC, durationSec * SEEK_RATIO));
    }

    // 目标位置 = 起手位置 + 位移跨度 + 边缘续拖累计；夹在 0-100，并同步回写 extraSec
    // （顶到片头/片尾后不再攒"看不见的债"，往回拖立刻跟手）
    function applySeek() {
        var slider = positionSlider();
        if (!slider || !state.durationSec) return false;
        var w = window.innerWidth || 1;
        var fromDrag = (state.lastDx / w) * state.perScreenSec;
        var maxOffset = (100 - state.basePct) / 100 * state.durationSec;
        var minOffset = -state.basePct / 100 * state.durationSec;
        var offsetSec = fromDrag + state.extraSec;
        if (offsetSec > maxOffset) offsetSec = maxOffset;
        else if (offsetSec < minOffset) offsetSec = minOffset;
        state.extraSec = offsetSec - fromDrag;
        state.targetPct = state.basePct + (offsetSec / state.durationSec) * 100;
        // 走原生拖动：进度条跟随、位置文本/缩略图气泡显示目标时间、OSD 自动弹出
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
        state.edgeTimer = setInterval(function () {
            if (!state.active || state.mode !== "seek" || !state.edgeDir) {
                stopEdgeTimer();
                return;
            }
            var now = Date.now();
            if (now - state.edgeSince < EDGE_DWELL_MS) {
                state.edgeLastTick = now;
                return;
            }
            // 按真实经过时间推进，定时器抖动不影响速度
            var dt = Math.min(0.5, (now - state.edgeLastTick) / 1000);
            state.edgeLastTick = now;
            state.extraSec += state.edgeDir * state.perScreenSec * EDGE_RATE * dt;
            applySeek();
        }, EDGE_TICK_MS);
    }

    // 手指顶到左右边缘才开始续拖（用 clientX 判断，不能用 dx：起手点在屏幕中间时 dx 到不了 ±0.9w）
    function updateEdge(clientX) {
        var w = window.innerWidth || 1;
        var dir = clientX >= w * EDGE_BAND ? 1 : (clientX <= w * (1 - EDGE_BAND) ? -1 : 0);
        if (dir === state.edgeDir) return;
        stopEdgeTimer();
        if (!dir) return;
        state.edgeDir = dir;
        state.edgeSince = Date.now();
        startEdgeTimer();
    }

    function hintElement() {
        var el = document.getElementById(HINT_ID);
        if (el) return el;
        el = document.createElement("div");
        el.id = HINT_ID;
        el.style.cssText = [
            "position:fixed", "left:50%", "top:12%", "transform:translateX(-50%)",
            "padding:10px 22px", "border-radius:20px", "background:rgba(0,0,0,.65)",
            "color:#fff", "font-size:22px", "font-family:sans-serif", "z-index:2147483647",
            "pointer-events:none", "opacity:0", "transition:opacity .15s"
        ].join(";");
        document.body.appendChild(el);
        return el;
    }

    var hideTimer = null;
    function showHint(text) {
        var el = hintElement();
        el.textContent = text;
        el.style.opacity = "1";
        if (hideTimer) clearTimeout(hideTimer);
        hideTimer = setTimeout(function () {
            el.style.opacity = "0";
        }, 900);
    }

    // 长按 2x 的 ▶▶▶ 流光角标（同 Carnival：videoosd.html 里的 .playbackMultiply）
    function setMultiply(on) {
        var el = document.querySelector(".playbackMultiply");
        if (!el) {
            showHint(on ? "2×" : "");
            return;
        }
        if (on) el.classList.remove("hide"); else el.classList.add("hide");
    }

    function vibrate(ms) {
        try {
            if (window.navigator && window.navigator.vibrate) window.navigator.vibrate(ms);
        } catch (e) { /* ignore */ }
    }

    function brightnessOf(p) {
        try {
            var v = playbackManager.getBrightness(p);
            return typeof v === "number" ? v : 50;
        } catch (e) {
            return 50;
        }
    }

    function volumeOf(p) {
        try {
            var v = playbackManager.getVolume(p);
            return typeof v === "number" ? v : 50;
        } catch (e) {
            return 50;
        }
    }

    // 原生 OSD 底部条：seek 期间要它可见（气泡/进度条才有尺寸）
    var viewManager = null;
    try {
        require(["../viewmanager/viewmanager.js"], function (vm) {
            viewManager = vm && vm.default ? vm.default : vm;
        });
    } catch (e) { /* ignore */ }

    function showNativeOsd() {
        try {
            if (viewManager && typeof viewManager.currentViewController === "function") {
                var controller = viewManager.currentViewController();
                if (controller && typeof controller.showOsd === "function") {
                    controller.showOsd();
                    return;
                }
            }
        } catch (e) { /* ignore */ }
        // 兜底：直接让原生底部条可见
        try {
            var bottom = document.querySelector(".videoOsdBottom");
            if (bottom) bottom.classList.remove("hide", "videoOsdBottom-hidden");
        } catch (e) { /* ignore */ }
    }

    // OSD 自带的进度/音量滑块要自己处理拖动，别被全屏手势抢走
    function onOsdControl(target) {
        var el = target;
        while (el && el !== document.body) {
            if (el.classList && el.classList.contains("sliderContainer")) return true;
            var tag = (el.tagName || "").toLowerCase();
            if (tag === "input" || tag === "button" || tag === "a") return true;
            el = el.parentNode;
        }
        return false;
    }

    function onTouchStart(e) {
        if (e.touches.length !== 1) return;
        if (!usable()) return;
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
            state.baseTicks = playbackManager.getCurrentTicks(p) || 0;
            state.durationTicks = playbackManager.duration(p) || 0;
        } catch (err) {
            state.baseTicks = 0;
            state.durationTicks = 0;
        }
        // 原生滑块认的是 0-100 百分比，起始值按当前位置换算
        state.basePct = state.durationTicks
            ? Math.max(0, Math.min(100, (state.baseTicks / state.durationTicks) * 100))
            : 0;
        state.durationSec = state.durationTicks / TICKS_PER_SEC;
        state.perScreenSec = seekSecondsPerScreen(state.durationSec);
        state.extraSec = 0;
        state.lastDx = 0;
        stopEdgeTimer();
        try {
            state.baseRate = playbackManager.getPlaybackRate(p) || 1;
        } catch (err) { /* ignore */ }

        if (state.longPressTimer) clearTimeout(state.longPressTimer);
        state.longPressTimer = setTimeout(function () {
            if (!state.active || state.mode) return;
            state.mode = "rate";
            vibrate(15);
            try {
                playbackManager.setPlaybackRate(state.baseRate * 2, p);
            } catch (err) { /* ignore */ }
            setMultiply(true);
        }, LONG_PRESS_MS);
    }

    function onTouchMove(e) {
        if (!state.active || e.touches.length !== 1) return;
        if (state.mode === "rate") return;
        var p = currentPlayer();
        if (!p) return;

        var t = e.touches[0];
        var dx = t.clientX - state.startX;
        var dy = t.clientY - state.startY;
        var w = window.innerWidth;
        var h = window.innerHeight;

        // 全屏任意位置横滑 = seek；纵向明显偏大才归给音量/亮度（1.2 倍余量防斜滑误判）
        if (!state.mode) {
            if (state.durationTicks && positionSlider() && Math.abs(dx) > SWIPE_START && Math.abs(dx) > Math.abs(dy) * 1.2) {
                state.mode = "seek";
                showNativeOsd();
                console.log("[stashgesture] seek start basePct=" + state.basePct.toFixed(2) + " dur=" + state.durationTicks);
                if (state.longPressTimer) { clearTimeout(state.longPressTimer); state.longPressTimer = null; }
            } else if (Math.abs(dy) > VERTICAL_START && Math.abs(dy) > Math.abs(dx) * 1.2) {
                state.mode = state.startX > w / 2 ? "volume" : "bright";
                if (state.longPressTimer) { clearTimeout(state.longPressTimer); state.longPressTimer = null; }
            }
        }

        if (state.mode === "seek") {
            if (!state.durationSec) return;
            state.lastDx = dx;
            if (!applySeek()) {
                console.log("[stashgesture] seek skipped: slider missing dur=" + state.durationTicks);
                return;
            }
            updateEdge(t.clientX);
        } else if (state.mode === "volume") {
            var vol = state.baseVolume - (dy / h) * 120;
            vol = Math.max(0, Math.min(100, vol));
            try {
                playbackManager.setVolume(Math.round(vol), p);
            } catch (err) { /* ignore */ }
            showHint("音量 " + Math.round(vol) + "%");
        } else if (state.mode === "bright") {
            var br = state.baseBrightness - (dy / h) * 120;
            br = Math.max(0, Math.min(100, br));
            try {
                playbackManager.setBrightness(Math.round(br), p);
            } catch (err) { /* ignore */ }
            showHint("亮度 " + Math.round(br) + "%");
        }
    }

    function onTouchEnd(e) {
        if (!state.active) return;
        var p = currentPlayer();
        stopEdgeTimer();
        if (state.longPressTimer) {
            clearTimeout(state.longPressTimer);
            state.longPressTimer = null;
        }
        if (state.mode === "rate" && p) {
            try {
                playbackManager.setPlaybackRate(state.baseRate, p);
            } catch (err) { /* ignore */ }
            setMultiply(false);
        } else if (state.mode === "seek") {
            var slider = positionSlider();
            if (slider && state.targetPct !== null && Math.abs(state.targetPct - state.basePct) >= 0.05) {
                slider.setValue(state.targetPct);
                // 原生 change 事件 → playbackManager.seekPercent(value)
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

    function install() {
        document.addEventListener("touchstart", onTouchStart, { passive: true });
        document.addEventListener("touchmove", onTouchMove, { passive: true });
        document.addEventListener("touchend", onTouchEnd, { passive: true });
        document.addEventListener("touchcancel", onTouchEnd, { passive: true });
    }

    install();

    return function () {};
});
