/*
 * 播放器接入
 * ------------------------------------------------------------------------
 * ApiClient、PlaybackManager（带 key 的封装）、当前影片 id、播放位置与 seek、总时长、可用 video 元素、暂停判定。
 * 原始位置：assets/preview-timeline/sjp-preview-timeline.js L203-L343
 * 导出：apiClient, withKey, ensurePlaybackManager, currentItemId, positionTicks, seekTo, totalSeconds, usableVideo, playerPaused
 */

import { global } from './env.js';
import { doc, log, state } from './10-constants.js';

function apiClient() {
    try {
        if (global.ApiClient) {
            return global.ApiClient;
        }
    } catch (e) {
        // ignore
    }
    return null;
}

function withKey(url) {
    var api = apiClient();
    var token = "";
    try {
        token = api && typeof api.accessToken === "function"
            ? api.accessToken()
            : (api && api._accessToken) || "";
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
    global.Emby.importModule("./modules/common/playback/playbackmanager.js").then(function (pm) {
        state.pm = pm;
    }, function () {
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
        // 没在播时 currentItem 为空，正常
    }
    return "";
}

function positionTicks() {
    var video = doc.querySelector("video");
    if (video && !isNaN(video.currentTime) && video.currentTime > 0) {
        return Math.round(video.currentTime * 10000000);
    }
    try {
        if (state.pm && state.pm.currentTime) {
            return state.pm.currentTime() || 0;
        }
    } catch (e) {
        // ignore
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
        video.currentTime = ticks / 10000000;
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
    // 原生播放器（Andriod 端 WebView 里的 ExoPlayer）没有 <video>，
    // 总长只能问 playbackManager。
    var pm = state.pm;
    if (pm && typeof pm.duration === "function") {
        try {
            var ticks = pm.duration();
            if (ticks > 0) {
                return ticks / 10000000;
            }
        } catch (e) {
            // ignore
        }
    }
    return info.count * info.interval;
}

// 只认「真的在播的」<video>：原生播放器模式下页面里可能残留一个空壳元素
// （readyState 0、duration NaN），拿它当时间源会让条带永远停在 0。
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
        // ignore
    }
    return false;
}

function probeUrl(parts) {
    // 客户端里页面可能是 file:// 加载的，相对路径不会打到服务器 —— 用
    // ApiClient.serverAddress() 拼绝对地址，服务端访问日志才看得到。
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

export { apiClient, withKey, ensurePlaybackManager, currentItemId, positionTicks, seekTo, totalSeconds, usableVideo, playerPaused, probeUrl };
