/* 公共模式网页图片遮罩：只改 CSS 显示，绝不修改或重新编码原图。 */
(function () {
    "use strict";
    if (window.__stashPublicModeMask) {
        return;
    }

    var STYLE_ID = "stashtool-public-mode-mask-style";
    var CLASS_NAME = "stashtool-public-mask";
    var SCOPE = "body." + CLASS_NAME + " ";
    // 媒体库磁贴：卡上挂 data-id="stash-*|clib-*|tag-*"（本仓库 id 体系见 stashtool-dev-ops），
    // 图是库封面（library_cards.py 合成的卡片图），不是影片内容，不需要遮。
    // ⚠️ 判据不能用「有没有 data-id」：影片详情页顶部主视图那张卡也带 data-id（= 当前条目 id），
    // 按有无 data-id 放行会把详情页主视图一起漏掉。所以只认库 id 前缀。
    var LIBRARY_IDS = ["stash-", "clib-", "tag-"];
    var masked = [
        ".cardImage",
        ".cardImageContainer > img",
        ".detailImageContainer img",
        ".itemBackdrop img",
        ".backdropImage",
        'img[src*="/Images/"]',
        'img[src*="/ActorStill"]',
        '[style*="/Images/"]',
        '[style*="/ActorStill"]'
    ];
    var scaled = [
        ".cardImage",
        ".cardImageContainer > img",
        ".detailImageContainer img"
    ];
    // 媒体库磁贴反向覆盖：选择器特异性比上面几条高，且同为 !important，后写即可生效。
    var exempted = [
        ".cardImage",
        ".cardImageContainer > img",
        'img[src*="/Images/"]',
        '[style*="/Images/"]'
    ];

    var css = ""
        + prefix(masked) + "{filter:blur(14px) brightness(.68)!important;}"
        + prefix(scaled) + "{transform:scale(1.06);}"
        + SCOPE + ".cardImageContainer,"
        + SCOPE + ".detailImageContainer {overflow:hidden;}"
        + libraryCard(exempted) + "{filter:none!important;transform:none!important;}";

    function prefix(list) {
        return list.map(function (selector) {
            return SCOPE + selector;
        }).join(",");
    }

    function libraryCard(list) {
        var cards = LIBRARY_IDS.map(function (prefix) {
            return SCOPE + ".card[data-id^=\"" + prefix + "\"] ";
        });
        var out = [];
        list.forEach(function (selector) {
            cards.forEach(function (card) {
                out.push(card + selector);
            });
        });
        return out.join(",");
    }

    function ensureStyle() {
        if (document.getElementById(STYLE_ID)) {
            return;
        }
        var style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = css;
        (document.head || document.documentElement).appendChild(style);
    }

    function setVisible(visible) {
        if (document.body) {
            document.body.classList.toggle(CLASS_NAME, !!visible);
        }
    }

    function clientApi() {
        var api = window.ApiClient;
        if (api && typeof api.getUrl === "function" && typeof api.getJSON === "function") {
            return api;
        }
        var avdb = window.AvdbMagicToolsClient;
        if (avdb && typeof avdb.getRuntime === "function") {
            try {
                var runtime = avdb.getRuntime();
                if (runtime && runtime.apiClient) {
                    return runtime.apiClient;
                }
            } catch (error) {
                // 客户端尚未就绪时保持现状，下一轮再试。
            }
        }
        return null;
    }

    function refresh() {
        var api = clientApi();
        if (!api) {
            return Promise.resolve(false);
        }
        return Promise.resolve(api.getJSON(api.getUrl("PublicMode/Configuration")))
            .then(function (config) {
                var visible = !!(config && config.Enabled && config.ImageMask);
                setVisible(visible);
                return visible;
            })
            .catch(function () {
                return false;
            });
    }

    ensureStyle();
    refresh();
    window.setInterval(refresh, 4000);
    document.addEventListener("visibilitychange", refresh);
    window.__stashPublicModeMask = { refresh: refresh, className: CLASS_NAME };
}());
