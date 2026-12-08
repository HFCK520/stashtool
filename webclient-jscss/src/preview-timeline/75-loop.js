/*
 * 跟随播放的主循环
 * ------------------------------------------------------------------------
 * onFrame（播放中跟随滚动、重同步）、timeSource（播放位置来源选择）、startLoop / stopLoop。
 * 原始位置：assets/preview-timeline/sjp-preview-timeline.js L951-L1073
 * 导出：onFrame, timeSource, startLoop, stopLoop
 */

import { global } from './env.js';
import { RESYNC_LIMIT, SEEK_HOLD_MS, state } from './10-constants.js';
import { applyTranslate, secondsForTranslate, translateFor } from './65-geometry.js';
import { playerPaused, usableVideo } from './40-playback.js';
import { updateHighlight } from './70-browse.js';
import { syncExpanded, isGridMode } from './58-expand.js';

function onFrame(ts) {
    state.raf = global.requestAnimationFrame(onFrame);
    if (!state.open || !state.info || !state.view) {
        state.lastFrame = 0;
        return;
    }
    var now = ts || (global.performance ? performance.now() : Date.now());
    var dt = state.lastFrame ? Math.min(0.25, (now - state.lastFrame) / 1000) : 0;
    state.lastFrame = now;

    var src = timeSource(now);
    // 真实播放时刻单独维护：高亮只认它。
    // 浏览（拖/滚）时条带移到别处，但播放没停，高亮得钉在正在播的那一格。
    // 点击 seek 后的宽限期：视频 currentTime 还停在旧位置，这时候按它纠偏
    // 会把刚滚过去的带子拽回来；等视频真正到位（或超时）再恢复跟随。
    if (state.seekHold) {
        if (now - state.seekHold.at > SEEK_HOLD_MS ||
                (src && Math.abs(src.sec - state.seekHold.to) <= Math.max(1, RESYNC_LIMIT))) {
            state.seekHold = null;
        }
    }
    if (state.seekHold) {
        state.play = state.seekHold.to;         // 宽限期内：只认点击的目标时刻
    } else if (src) {
        if (src.paused) {
            state.play = src.sec;               // 暂停：跟着真实时间走
        } else {
            state.play += dt * src.rate;        // 播放：匀速推进
            var err = src.sec - state.play;
            if (Math.abs(err) > RESYNC_LIMIT) {
                state.play = src.sec;           // seek / 掉帧：硬对齐
            } else {
                state.play += err * Math.min(1, dt * 3);   // 缓慢纠偏
            }
        }
    } else if (!state.dragging && !state.browsing) {
        state.play = state.shown;               // 没有时间源时退回条带位置
    }
    if (state.dragging || state.browsing) {
        // 拖动 / 浏览：条带停在手放下的位置，不改播放进度
        state.settle = null;
        state.shown = secondsForTranslate(state.translate);
    } else if (state.settle) {
        // 归位滑行：smoothstep 起步/收尾都柔和。终点：点击 seek 用固定目标
        // （st.to），浏览归位则每帧跟当前 play 重算（播放还在往前走）。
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
                state.duration = dTicks / 10000000;
            }
        } catch (e) {
            // ignore
        }
    }
    if (!state.dragging && !isGridMode()) {
        // 拖动时位置由 onPointerMove 直接写（增量累积在 dragTarget 里）；
        // 这里再从 shown 反推会把亚像素增量抹掉，和手指打架。
        // 网格态（整屏）不动横向位移，滚动交给容器。
        applyTranslate(translateFor(state.shown));
    }
    // 高亮只跟播放位置走：浏览时条带移开，高亮留在正在播的那一格
    updateHighlight(state.play);
    // 整屏网格：按 interval 一格一格跳，整面墙跟着滚一行（收回条带时空转）
    syncExpanded(state.play);
    if (!state.dragging && !state.browsing) {
        state.lastSeconds = state.shown;
    }
}

// 时间源：优先真在播的 <video>（网页端）；没有就用 playbackManager 报时
// （Android 客户端是 WebView + 原生播放器，页面上没有 <video>）。
// 原生那边大约 200ms 报一次，两次之间按墙钟外推，位移才连续。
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
    var sec = ticks > 0 ? ticks / 10000000 : 0;
    var paused = playerPaused(pm);
    if (sec !== state.natSec) {
        state.natSec = sec;
        state.natAt = now;
    }
    if (paused || !state.natAt) {
        return { sec: sec, paused: true, rate: 1 };
    }
    // 报时之间外推。客户端约 200ms 报一次；超过 1.5s 没新报时（暂停/缓冲/断流）
    // 就停住等对齐，别自己往前跑。
    if (now - state.natAt > 1500) {
        return { sec: sec, paused: true, rate: 1 };
    }
    var elapsed = Math.min(1.4, (now - state.natAt) / 1000);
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

export { onFrame, timeSource, startLoop, stopLoop };
