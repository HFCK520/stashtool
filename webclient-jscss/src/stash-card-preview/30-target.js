/*
 * 卡片识别：DOM 节点 → {card, scene-<id>, 覆盖层宿主, 接口前缀}
 * ------------------------------------------------------------------------
 * Emby 4.10 的卡片**不在 DOM 上带条目 id**（`data-id` 只有库磁贴那种静态卡有），
 * 卡片是 JS 闭包持有 item 的，外部脚本拿不到。可靠的做法是从封面图地址里取：
 *   <img class="cardImage" src="/emby/Items/scene-29751/Images/Primary?…">
 *   <div class="cardImage" style="background-image:url(…/Items/scene-29751/…)">
 *
 * 作用范围只限**媒体库卡片**（列表页 / 首页轨道里的卡片）：
 *   · 必须在 `.itemsContainer` 里；
 *   · 不在详情页（`.itemView`）里 —— 详情页的「章节」「剧照」「所属合集」「其他类似」
 *     都是同一套 .card 结构，章节卡的图地址还是 `Items/scene-X/Images/Chapter/N`，
 *     不排除就会在章节缩略图上播整片预览（用户实测反馈）；
 *   · 不在 `.chaptersItemsContainer` 里，图地址带 `/Images/Chapter/` 的也一律不做。
 *
 * 请求地址必须拼成绝对 URL：Android 客户端是从 `file:///android_asset/www/index.html`
 * 起的页面，脚本里写 `/Videos/...` 会被解析成 `file:///Videos/...`（永远到不了服务端，
 * 预览拉不到 → click 又被吞掉 = 卡片「点了没反应」）。前缀直接沿用卡片封面自己的地址
 * （`http://host:port/emby`），网页端与客户端都天然正确。
 */

import { global, doc } from './env.js';
import { ITEM_RE } from './10-constants.js';

function cardOf(node) {
    var el = node;
    while (el && el !== doc) {
        if (el.nodeType === 1 && el.classList && el.classList.contains("card")) {
            // 卡片尺寸测量用的隐藏测试卡（imageSizeTestCard）不是内容卡
            if (el.classList.contains("imageSizeTestCard")) return null;
            return isLibraryCard(el) ? el : null;
        }
        el = el.parentNode;
    }
    return null;
}

// 媒体库卡片 = 列表容器里的卡片；详情页里只放行这两条内容轨：
//   · .similarItemsContainer —— 影片详情「其他类似」
//   · .linkedItems           —— 合集 / 演员详情的条目列表（「项目」/「出演的视频」）
// 其余区块（章节 / 剧照 / 所属合集 / 顶部封面 / 媒体信息）仍然不做 —— 它们的 .card
// 结构和媒体库卡片一模一样，不排除就会在缩略图或大封面上播整片预览。
function isLibraryCard(card) {
    if (!card || typeof card.closest !== "function") return false;
    if (!card.closest(".itemsContainer")) return false;
    if (card.closest(".chaptersItemsContainer")) return false;
    if (card.closest(".appearsOnListsItemsContainer")) return false;
    if (card.closest(".similarItemsContainer, .linkedItems")) return true; // 详情页内容轨
    if (card.closest(".itemView")) return false; // 详情页其余区块
    return true;
}

function matchItem(text) {
    if (!text) return "";
    if (/\/images\/chapter\//i.test(text)) return ""; // 章节缩略图
    var found = ITEM_RE.exec(text);
    return found ? found[1] : "";
}

function imageSource(card) {
    var image = card.querySelector("img.cardImage") || card.querySelector("img");
    var src = image ? (image.getAttribute("src") || "") : "";
    if (src) return src;
    var nodes = card.querySelectorAll(".cardImage, .cardImageContainer");
    for (var i = 0; i < nodes.length; i++) {
        if (!global.getComputedStyle) break;
        var bg = global.getComputedStyle(nodes[i]).backgroundImage || "";
        var found = /url\((?:"|')?([^"')]+)/i.exec(bg);
        if (found) return found[1];
    }
    return "";
}

function sceneIdOf(card) {
    if (!card || !card.querySelector) return "";
    var src = imageSource(card);
    var id = matchItem(src);
    if (id) return id;
    if (!src) return "";
    // 背景图可能包了 url("…")，再试一次
    var found = /url\((?:"|')?([^"')]+)/i.exec(src);
    return found ? matchItem(found[1]) : "";
}

// 卡片封面地址里 `/items/` 之前的部分，即「协议+主机+前缀」（如 http://host:18098/emby）
function apiOrigin() {
    if (global.ApiClient && typeof global.ApiClient.serverAddress === "function") {
        try {
            var address = String(global.ApiClient.serverAddress() || "");
            if (address) return address.replace(/\/+$/, "");
        } catch (error) {
            // 未登录时拿不到，退回同源
        }
    }
    return global.location ? String(global.location.origin || "").replace(/\/+$/, "") : "";
}

function itemBase(card) {
    var src = imageSource(card);
    var index = src.toLowerCase().indexOf("/items/");
    if (index > 0) {
        var base = src.slice(0, index);
        if (/^https?:\/\//i.test(base)) return base; // 绝对地址：原样用
        if (base.charAt(0) === "/") {
            // 同源相对地址（网页端）：用 ApiClient / location.origin 补全
            var origin = apiOrigin();
            if (origin) return origin + base;
        }
    }
    // 拿不到 /items/ 前缀（客户端某些图片形态）：退回服务器地址
    return apiOrigin();
}

function layerHost(card) {
    if (!card) return null;
    // 封面容器（position:relative、圆角、contain:paint 会把覆盖层裁在卡片内）
    var host = card.querySelector(".cardImageContainer") || card.querySelector(".cardBox");
    return host || card;
}

export { cardOf, isLibraryCard, sceneIdOf, itemBase, layerHost, matchItem };
