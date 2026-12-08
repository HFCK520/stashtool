/*
 * 取缩略图并建面板
 * ------------------------------------------------------------------------
 * parsePlaylist（Playlist 接口里的缩略图轨道）、load、build（面板骨架 + 格子 DOM + 事件绑定）。
 * 原始位置：assets/preview-timeline/sjp-preview-timeline.js L557-L707
 * 导出：parsePlaylist, load, build
 */

import { log, state } from './10-constants.js';
import { exitBrowse, updateHighlight } from './70-browse.js';
import { closeTab, openTab, showTabBar } from './55-tabbar.js';
import { apiClient, positionTicks, withKey } from './40-playback.js';
import { el } from './20-styles.js';
import { fmtTime } from './30-format.js';
import { onPointerDown, onWheel, stopTouchBubble } from './80-pointer.js';
import { applyTranslate, bindVideo, layout, translateFor } from './65-geometry.js';
import { bindView, mountGrip, resetExpand } from './58-expand.js';

// ---------------------------------------------------------------- 数据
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
        closeTab(true);                    // 换片：面板内容马上要清掉，不演收起过渡
    }
    if (!itemId) {
        return;
    }
    var api = apiClient();
    if (!api) {
        return;
    }
    var url = withKey(api.getUrl("Videos/" + itemId + "/Trickplay/320/tiles.m3u8"));
    fetch(url, { credentials: "same-origin" }).then(function (response) {
        if (!response.ok) {
            return "";
        }
        return response.text();
    }).then(function (text) {
        if (token !== state.token) {
            return;
        }
        var info = parsePlaylist(text);
        if (!info) {
            return;
        }
        build(info, itemId);
    }).catch(function (error) {
        log("读取预览清单失败", error);
    });
}

function build(info, itemId) {
    resetExpand();                      // 换片/重建：从条带态重来（别留着上一部的网格）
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
    bindView(view);                     // 网格态：点格子跳转

    view.addEventListener("pointerdown", onPointerDown);
    view.addEventListener("wheel", onWheel, { passive: false });
    // 重打包的安卓客户端（emby-client/stashgesture）在 document 上挂了
    // 「全屏横拖 = seek」的 touchstart/touchmove（冒泡阶段、passive），
    // 它只跳过 .sliderContainer/input/button/a，不认识这条 div 带子，
    // 于是在预览条上左右拨动会被它当成全屏横滑去驱动原生进度条。
    // 这里把触屏事件就地截住，不让它冒到 document；与 pointer 拖动互不干扰。
    view.addEventListener("touchstart", stopTouchBubble, { passive: true });
    view.addEventListener("touchmove", stopTouchBubble, { passive: true });
    view.addEventListener("touchend", stopTouchBubble, { passive: true });
    view.addEventListener("touchcancel", stopTouchBubble, { passive: true });

    var row = el("div", "sjpPtlRow");
    row.appendChild(view);

    state.panel.textContent = "";       // 先清空，再挂行 + 把手（把手挂在面板上，得在清空之后）
    state.panel.appendChild(row);
    mountGrip(state.panel);             // 面板上沿的小条：向上拖，整行拉成整屏
    state.panel.setAttribute("data-sjp-ptl-item", itemId);

    if (state.btn) {
        state.btn.classList.remove("hide");
    }
    showTabBar();
    layout();
    bindVideo();
    state.shown = state.lastSeconds > 0 ? state.lastSeconds : positionTicks() / 10000000;
    state.play = state.shown;
    applyTranslate(translateFor(state.shown));
    updateHighlight(state.play);

    if (state.open) {
        // 换片时标签还开着：沿用打开状态，重新贴到当前时间
        openTab();
    }
}

export { parsePlaylist, load, build };
