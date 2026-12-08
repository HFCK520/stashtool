/*
 * Stash 客户端手势 —— 入口
 * ------------------------------------------------------------------------
 * 构建：node build.mjs stash-gesture  →  dist/stash-gesture.js
 * 部署：python3 tools/deploy.py --only stash-gesture --apply
 *
 * 这是从「重打包客户端内置插件」搬到「个性化管理（CustomCssJS）」的那条：
 *   · 客户端不再内置任何手势代码，包内 app.js / videoosd.html 恢复原样；
 *   · 脚本由 stashtool 下发，登录后 `new Function` 执行，改手势不用重装 APK；
 *   · 2× 角标改为运行期插入（原来打在 videoosd.html 里）。
 *
 * 安装顺序：等 Emby.importModule 就绪 → 判断布局（TV 跳过）→ 预载 viewmanager
 * → 加载 playbackManager → 挂 document 上的 touch 监听。
 * 重复执行（换服务器/重新登录）时由 window.__stashGesture 兜住，不会装两次。
 */

import { global, doc } from './env.js';
import { BUILD, state, log } from './10-constants.js';
import { whenReady, loadLayout, loadViewManager, loadPlaybackManager } from './20-modules.js';
import { onTouchStart, onTouchMove, onTouchEnd } from './50-touch.js';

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
    // 桌面浏览器（没有触摸点）不装；WebView / 手机 / 平板照装
    if (typeof navigator !== "undefined" && navigator.maxTouchPoints === 0) {
        return;
    }
    state.starting = true;
    whenReady(function (ok) {
        if (!ok) {
            state.starting = false;
            log("Emby.importModule unavailable, skip");
            return;
        }
        loadLayout(function (isTv) {
            if (isTv) {
                state.starting = false;
                log("tv layout, skip");
                return;
            }
            loadViewManager();
            loadPlaybackManager(function (pm) {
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
