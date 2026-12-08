/*
 * Emby 模块接入
 * ------------------------------------------------------------------------
 * 原 AMD 插件靠 `define(["playbackManager", "layoutManager"], …)` 直接拿模块；
 * 服务端注入的脚本没有 AMD 上下文，改用 Emby web 的公开入口
 * `window.Emby.importModule(path)`（返回 Promise，与 SJP 预览时间轴同一路径，
 * 真机 stash.7 已验证能拿到 playbackManager / layoutManager / viewmanager）。
 *
 * 原始位置：emby-client/patches/stashgesture-plugins.js L47-L64（currentPlayer/usable）、
 *           L204-L209（viewmanager 预加载）
 * 导出：importModule, whenReady, loadLayout, loadViewManager, loadPlaybackManager,
 *       currentPlayer, usable, volumeOf, brightnessOf
 */

import { global } from './env.js';
import { state, log } from './10-constants.js';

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

// Emby 还没就绪时（登录后极早期、脚本先于 app.js 尾部执行）等一小会儿再试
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
    setTimeout(function () { whenReady(cb, left - 1); }, 300);
}

// 布局：TV 布局不装手势（原版同样跳过，见 stashgesture-plugins.js L5-L7）
// 拿不到 layoutmanager 时按「非 TV」处理——这套脚本只服务手机/平板客户端
function loadLayout(cb) {
    var p = importModule(LM_PATH);
    if (!p || typeof p.then !== "function") {
        cb(false);
        return;
    }
    p.then(function (lm) {
        cb(!!(lm && lm.tv));
    }, function (e) {
        log("layoutmanager load failed: " + e);
        cb(false);
    });
}

function loadViewManager() {
    if (state.vm || state.vmLoading) return;
    state.vmLoading = true;
    var p = importModule(VM_PATH);
    if (!p || typeof p.then !== "function") return;
    p.then(function (vm) {
        state.vm = vm && vm.default ? vm.default : vm;
    }, function (e) {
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
    p.then(function (pm) {
        state.pm = pm && pm.default ? pm.default : pm;
        state.pmLoading = false;
        cb(state.pm);
    }, function (e) {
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

export {
    importModule, whenReady, loadLayout, loadViewManager, loadPlaybackManager,
    currentPlayer, usable, volumeOf, brightnessOf
};
