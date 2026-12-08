/*
 * 覆盖层：一条样式 + 单例 <video> / <img>
 * ------------------------------------------------------------------------
 * 只保留一个 video 和一个 img，在卡片之间搬动：
 *   · 多卡同时铺满 <video> 会各开一路解码（NAS 上同时点开一排卡片就是灾难）；
 *   · 搬动时先 pause + removeAttribute("src") + load()，把没下完的字节断掉，
 *     不会随着划动累积带宽。
 * 覆盖层 pointer-events:none —— 点击/悬停判定仍落在原卡片上，不挡交互。
 */

import { global, doc } from './env.js';
import { STYLE_ID, state } from './10-constants.js';

var STYLE_TEXT = [
    ".scpLayer{position:absolute;top:0;left:0;right:0;bottom:0;inset:0;width:100%;height:100%;",
    "display:block;object-fit:cover;object-position:center center;pointer-events:none;",
    "z-index:3;opacity:0;transition:opacity .18s ease;border-radius:inherit;background:#000}",
    ".scpLayer.scpOn{opacity:1}"
].join("");

function ensureStyles() {
    if (doc.getElementById(STYLE_ID)) return;
    var style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = STYLE_TEXT;
    (doc.head || doc.documentElement).appendChild(style);
}

function videoLayer() {
    if (state.video) return state.video;
    var video = doc.createElement("video");
    video.className = "scpLayer scpVideo";
    video.muted = true;
    video.defaultMuted = true;
    video.loop = true;
    video.playsInline = true;
    video.setAttribute("muted", "");
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.setAttribute("preload", "auto");
    video.setAttribute("disablepictureinpicture", "");
    video.setAttribute("disableremoteplayback", "");
    state.video = video;
    return video;
}

function imageLayer() {
    if (state.img) return state.img;
    var img = doc.createElement("img");
    img.className = "scpLayer scpImage";
    img.alt = "";
    img.draggable = false;
    state.img = img;
    return img;
}

function attach(layer, host) {
    if (!layer || !host) return;
    if (layer.parentNode === host && host.lastChild === layer) return;
    host.appendChild(layer);
}

function hide(layer) {
    if (!layer) return;
    layer.classList.remove("scpOn");
    layer.onload = null;
    layer.onerror = null;
    layer.onplaying = null;
    layer.onstalled = null;
    if (layer.tagName === "VIDEO") {
        try {
            layer.pause();
        } catch (error) {
            // 已卸载的节点 pause 会抛，忽略
        }
        try {
            layer.removeAttribute("src");
            layer.load(); // 断掉还在下的 Range 请求
        } catch (error) {
            // 同上
        }
    } else {
        try {
            layer.removeAttribute("src"); // 动画 WebP 去 src 就停
        } catch (error) {
            // 同上
        }
    }
    if (layer.parentNode) layer.parentNode.removeChild(layer);
}

function releaseAll() {
    hide(state.video);
    hide(state.img);
}

export { ensureStyles, videoLayer, imageLayer, attach, hide, releaseAll };
