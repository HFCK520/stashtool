/*! 公共模式网页图片模糊遮罩 | 由 webclient-jscss/src/public-mode-mask 构建，勿手改本文件 | public-mode-mask.js */
(() => {
  // src/public-mode-mask/main.js
  (function() {
    "use strict";
    if (window.__stashPublicModeMask) {
      return;
    }
    var STYLE_ID = "stashtool-public-mode-mask-style";
    var CLASS_NAME = "stashtool-public-mask";
    var SCOPE = "body." + CLASS_NAME + " ";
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
    var exempted = [
      ".cardImage",
      ".cardImageContainer > img",
      'img[src*="/Images/"]',
      '[style*="/Images/"]'
    ];
    var css = "" + prefix(masked) + "{filter:blur(14px) brightness(.68)!important;}" + prefix(scaled) + "{transform:scale(1.06);}" + SCOPE + ".cardImageContainer," + SCOPE + ".detailImageContainer {overflow:hidden;}" + libraryCard(exempted) + "{filter:none!important;transform:none!important;}";
    function prefix(list) {
      return list.map(function(selector) {
        return SCOPE + selector;
      }).join(",");
    }
    function libraryCard(list) {
      var cards = LIBRARY_IDS.map(function(prefix2) {
        return SCOPE + '.card[data-id^="' + prefix2 + '"] ';
      });
      var out = [];
      list.forEach(function(selector) {
        cards.forEach(function(card) {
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
        }
      }
      return null;
    }
    function refresh() {
      var api = clientApi();
      if (!api) {
        return Promise.resolve(false);
      }
      return Promise.resolve(api.getJSON(api.getUrl("PublicMode/Configuration"))).then(function(config) {
        var visible = !!(config && config.Enabled && config.ImageMask);
        setVisible(visible);
        return visible;
      }).catch(function() {
        return false;
      });
    }
    ensureStyle();
    refresh();
    window.setInterval(refresh, 4e3);
    document.addEventListener("visibilitychange", refresh);
    window.__stashPublicModeMask = { refresh, className: CLASS_NAME };
  })();
})();
