"""M3-b 注入脚本（等价 Emby.CustomCssJS 插件）。

对外端点（上游 sjp 实测，前端模块 `modules/CustomCssJS.js` 与「个性化」页面用）：
- `GET|POST /Plugins/98f76c3d-695f-4082-9220-ad5752e0859d/Configuration` —— 脚本存储的读写
- `GET /CustomCssJS/Scripts` —— 同形（客户端「个性化」页面列脚本）
- `GET /web/ConfigurationPages` —— Emby 网页端「插件」页签里的入口
- `GET /web/ConfigurationPage?name=...` —— 页面 HTML / 控制器 AMD 模块
  （**原样发 `plugin_pages/` 里从 上游 sjp 抓的字节**，界面与 sjp 完全一致：
  个性化 / 个性化管理 / 编辑页 / Stash 管理 五套页面 + 控制器 + ace 编辑器）
- `GET /web/stringset`、`GET /web/strings` —— 插件语言包（页面里的 globalize 靠它）
- `GET /web/custom-cssjs.js|.css` —— 已停用的静态注入文件，恒空体

存储用 `stashtool/emby/custom_store.py`（{config}/customcssjs.json），
形状 `{"customjs":[{name,description,state,content,date}], "customcss":[...]}`。

以下路径 **故意不注册**，因为 上游 sjp 的路由表里没有它们，命中通用兜底
（`{"Items":[],"TotalRecordCount":0,"StartIndex":0}`），注册成别的形状
反而会和生产不一致：
- 裸 `/ConfigurationPage`（只有 `/web/ConfigurationPage`）
- `/Plugins/{id}/Configuration/{page}`、`.../Configuration/pages/{page}`

小写变体（`/plugins/{id}/configuration`、`/customcssjs/scripts`）单独注册：
上游 sjp 的大小写映射对整张路由表生效，而本仓库中间件只认 router.py 里直连的
路由（子路由被 include 成 `_IncludedRouter`，模板拿不到），不补就会掉进兜底。
"""
from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Dict, List

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, RedirectResponse, Response

from ..custom_store import load, save

log = logging.getLogger("stashtool.emby.custom")

router = APIRouter()

# 与上游 sjp 一致的插件 id：客户端把它写死在自己的配置页里
PLUGIN_ID = "98f76c3d-695f-4082-9220-ad5752e0859d"

_NO_CACHE = {"Cache-Control": "no-cache"}


# ------------------------------------------------------------------ helpers

def _config_dir(request: Request) -> str:
    return str(request.app.state.settings.config_dir)


def _token(request: Request) -> str:
    """Emby 客户端三种带 token 的方式（上游 sjp 只认前两种，这里多收一种无妨）。"""
    return (request.headers.get("x-emby-token")
            or request.headers.get("x-mediaBrowser-token")
            or request.query_params.get("api_key")
            or request.query_params.get("ApiKey")
            or "")


async def _json_body(request: Request) -> Any:
    try:
        return await request.json()
    except Exception:
        return None


# ------------------------------------------------------------------ 插件配置

@router.get("/Plugins/{plugin_id}/Configuration")
@router.get("/plugins/{plugin_id}/configuration")   # 上游 sjp 的大小写映射对全表生效，这里逐条补
async def plugin_configuration_get(plugin_id: str, request: Request):
    """任意 plugin_id 都回同一份存储（上游 sjp 实测 `otherid` 也照回）。"""
    return JSONResponse(load(_config_dir(request)))


@router.post("/Plugins/{plugin_id}/Configuration")
@router.post("/plugins/{plugin_id}/configuration")
async def plugin_configuration_post(plugin_id: str, request: Request):
    """写回存储。

    带 `customjs` / `customcss` 才落盘，其余（含空对象）只回 Updated：
    老客户端保存时会顺手 POST 一堆无关字段，别把它们覆盖成空集。
    """
    if not _token(request):
        return JSONResponse({"error": "unauthorized"}, status_code=401)
    body = await _json_body(request)
    if body is None:
        return JSONResponse({"error": "bad json"}, status_code=400)
    if isinstance(body, dict) and ("customjs" in body or "customcss" in body):
        try:
            save(_config_dir(request), body)
        except Exception as exc:  # 磁盘只读/无权限时别把 500 页丢给客户端
            log.exception("custom store save failed: %s", exc)
            return JSONResponse({"error": "save failed"}, status_code=500)
    return JSONResponse({"Updated": True, "Message": ""})


@router.get("/CustomCssJS/Scripts")
@router.get("/customcssjs/scripts")
async def custom_scripts(request: Request):
    """插件自己的数据接口：用户端「个性化」页面靠它列服务器下发的脚本。"""
    return JSONResponse(load(_config_dir(request)))


# ------------------------------------------------------------------ 网页端页面入口

# 形状取自 上游 sjp 实测返回，勿自创字段：条目 0 的键集合会被客户端与比对脚本校验。
# 用户菜单那份（EnableInUserMenu + MenuIcon=tune + FeatureId）必须存在：
# 用户勾选状态存客户端 localStorage，入口没了就既不能选也不能关。
_CONFIGURATION_PAGES: List[Dict[str, Any]] = [
    {"Name": "customcssjs", "EnableInMainMenu": False, "EnableInUserMenu": True,
     "MenuIcon": "tune", "DisplayName": "个性化", "IsMainConfigPage": True,
     "FeatureId": "customcssjs", "ConfigurationPageType": "PluginConfiguration",
     "PluginId": PLUGIN_ID, "Translations": ["zh-CN"]},
    {"Name": "customcssjs_update", "EnableInMainMenu": False, "EnableInUserMenu": False,
     "DisplayName": "个性化", "ConfigurationPageType": "PluginConfiguration",
     "PluginId": PLUGIN_ID},
    {"Name": "customcssjs_provider", "EnableInMainMenu": True, "EnableInUserMenu": False,
     "MenuSection": "server", "MenuIcon": "settings", "DisplayName": "个性化管理",
     "IsMainConfigPage": True, "ConfigurationPageType": "PluginConfiguration",
     "PluginId": PLUGIN_ID, "Translations": ["zh-CN"]},
    {"Name": "customcssjs_provider_update", "EnableInMainMenu": False, "EnableInUserMenu": False,
     "DisplayName": "个性化管理", "ConfigurationPageType": "PluginConfiguration",
     "PluginId": PLUGIN_ID},
    {"Name": "sjp_admin", "EnableInMainMenu": True, "EnableInUserMenu": False,
     "MenuSection": "server", "MenuIcon": "tune", "DisplayName": "Stash 管理",
     "ConfigurationPageType": "PluginConfiguration", "PluginId": PLUGIN_ID},
]


@router.get("/web/ConfigurationPages")
@router.get("/web/configurationpages")
async def configuration_pages(request: Request):
    """客户端据此往设置栏里塞插件页。

    - 不带 `Name`：全部页面，客户端按 EnableInMainMenu / EnableInUserMenu 过滤；
    - 带 `Name=<页面名>`：只回那一条（客户端靠它读 `Translations`，再去
      `/web/strings` 拉语言包）。
    """
    name = (request.query_params.get("Name")
            or request.query_params.get("name") or "").strip().lower()
    pages = _CONFIGURATION_PAGES
    if name:
        pages = [p for p in pages if str(p.get("Name", "")).lower() == name]
    return JSONResponse(pages, headers=_NO_CACHE)


# 原版 `Plugin.GetTranslations()` 的语言包（strings/zh-CN.json 原件）。
_CUSTOM_STRINGS: Dict[str, str] = {
    "Code error": "代码错误",
    "Content:": "内容：",
    "Custom Css": "自定义Css",
    "Custom Css and JavaScrip": "个性化",
    "CustomCssJS Provider": "个性化管理",
    "Custom JavaScript": "自定义JavaScript",
    "deleted": "已删除",
    "Description:": "描述：",
    "For current Client": "应用于当前客户端",
    "Forced On": "强制使用",
    "From Local": "来自本地",
    "From Server": "来自服务器",
    "Load Scripts": "载入",
    "Name:": "名称：",
    "Name cannot be empty": "名称不能为空",
    "Name already exists": "名称已存在",
    "On": "开启",
    "Please Note Cross-Site Scripting Attacks": "请注意跨站脚本攻击",
    "Provided for All users": "提供给所有用户",
    "saved": "已保存",
    "State:": "状态：",
}


def _plugin_id_matches(value: str) -> bool:
    return (value or "").strip().lower() == PLUGIN_ID


@router.get("/web/stringset")
async def web_stringset(request: Request):
    """这个插件有哪些语言（原版只有 zh-CN）。"""
    pid = request.query_params.get("pluginId") or request.query_params.get("PluginId") or ""
    return JSONResponse(["zh-CN"] if _plugin_id_matches(pid) else [], headers=_NO_CACHE)


@router.get("/web/strings")
async def web_strings(request: Request):
    """插件语言包本体。"""
    pid = request.query_params.get("PluginId") or request.query_params.get("pluginId") or ""
    locale = (request.query_params.get("Locale")
              or request.query_params.get("locale") or "").strip().lower()
    if not _plugin_id_matches(pid) or not locale.startswith("zh"):
        return JSONResponse({}, headers=_NO_CACHE)
    return JSONResponse(_CUSTOM_STRINGS, headers=_NO_CACHE)


# ------------------------------------------------------------------ 页面 HTML

# 页面本体与控制器**逐字节**取自 上游 sjp：插件原件的 HTML + AMD 模块，
# 不再是自绘的最小页。界面完全一致是硬要求（用户逐项对拍），所以这里只做
# 「按页面名发字节」，一个字符都不要改：
#   `stashtool/emby/plugin_pages/<页面名>.html|.js` ← `GET /web/ConfigurationPage?name=<页面名>`
# 只有 sjp_admin.html 里的 `__STASH_URL__` 是模板位（按本实例配置填）。
# 更新这份资源的方法见 docs/…：`for n in …; do curl 上游 sjp/web/ConfigurationPage?name=$n; done`。
_PAGE_DIR = Path(__file__).resolve().parent.parent / "plugin_pages"

# 页面名 → (落盘文件名, media_type)。**不做 endswith("js") 之类的推断**：
# `customcssjs` 这个页面名本身就以 js 结尾，推断会把 HTML 请求当控制器发出去
# （客户端拿不到 data-controller，视图永远停在 loading —— 「点了就卡死」）。
_PAGE_ASSETS: Dict[str, tuple] = {
    "customcssjs": ("customcssjs.html", "text/html"),
    "customcssjsjs": ("customcssjsjs.js", "application/javascript"),
    "customcssjs_update": ("customcssjs_update.html", "text/html"),
    "customcssjs_updatejs": ("customcssjs_updatejs.js", "application/javascript"),
    "customcssjs_provider": ("customcssjs_provider.html", "text/html"),
    "customcssjs_providerjs": ("customcssjs_providerjs.js", "application/javascript"),
    "customcssjs_provider_update": ("customcssjs_provider_update.html", "text/html"),
    "customcssjs_provider_updatejs": ("customcssjs_provider_updatejs.js", "application/javascript"),
    # ace 编辑器（969KB）+ 两个语言 worker，编辑页的「内容」区靠它们
    "customcssjs_ace": ("customcssjs_ace.js", "application/javascript"),
    "customcssjs_ace_worker-css": ("customcssjs_ace_worker-css.js", "application/javascript"),
    "customcssjs_ace_worker-javascript": ("customcssjs_ace_worker-javascript.js", "application/javascript"),
    # 上游 sjp 的「Stash 管理」页：服务信息 + 打开 Stash 主界面按钮
    "sjp_admin": ("sjp_admin.html", "text/html"),
    "sjp_adminjs": ("sjp_adminjs.js", "application/javascript"),
}

_ASSET_CACHE: Dict[str, bytes] = {}


def _asset(filename: str) -> bytes:
    body = _ASSET_CACHE.get(filename)
    if body is None:
        body = (_PAGE_DIR / filename).read_bytes()
        _ASSET_CACHE[filename] = body
    return body


def _stash_url(request: Request) -> str:
    """「Stash 管理」页 data-stash-url = 本实例的 STASH_URL（上游 sjp 同口径）。"""
    try:
        return str(request.app.state.settings.get("STASH_URL") or "").rstrip("/")
    except Exception:  # noqa: BLE001 — 配置读不到也别把页面打成 500
        return ""



@router.get("/web/ConfigurationPage")
@router.get("/web/configurationpage")
async def configuration_page(request: Request):
    """`/web/configurationpage?name=...` —— 插件页面与控制器的唯一入口。

    一律按**页面名精确查表**发 上游 sjp 的原字节：页面是 HTML、控制器是 AMD 模块，
    两者在 上游 sjp 是两份独立文件。用 `endswith("js")` 猜类型会翻车——页面名
    `customcssjs` 自身就以 js 结尾，猜成控制器就把 JS 源码当 HTML 塞进视图，
    `data-controller` 不存在 → 视图永远初始化不了（点开就卡死）。
    """
    name = (request.query_params.get("name")
            or request.query_params.get("Name") or "").strip().lower()

    entry = _PAGE_ASSETS.get(name)
    if entry is not None:
        filename, ctype = entry
        try:
            body: bytes = _asset(filename)
        except OSError:
            # 本仓库不分发 Emby / 第三方插件的页面资源（见 docs/60-网页端资源.md）。
            # 页面本身直接跳到管理界面；控制器给一个空 AMD 模块，避免视图卡在 loading。
            if ctype == "application/javascript":
                return Response("define([],function(){return{}});\n",
                                media_type=ctype + "; charset=utf-8", status_code=200,
                                headers=_NO_CACHE)
            return RedirectResponse("/admin", status_code=302)
        if filename == "sjp_admin.html":
            # 只有这一处是模板：Stash 主界面地址按本实例配置填（上游 sjp 同口径）
            body = body.replace(b"__STASH_URL__", _stash_url(request).encode("utf-8"))
        return Response(body, media_type=ctype + "; charset=utf-8", headers=_NO_CACHE)

    # 老客户端缓存里的未知页面名：原来回「个性化管理」页，别 404 把视图卡在 loading
    try:
        return Response(_asset("customcssjs_provider.html"), media_type="text/html; charset=utf-8",
                        headers=_NO_CACHE)
    except OSError:
        return RedirectResponse("/admin", status_code=302)


# ------------------------------------------------------------------ 停用的静态注入文件

@router.get("/web/custom-cssjs.js")
@router.get("/web/custom-cssjs.css")
async def custom_loader(request: Request):
    """已停用，恒返回空体 + no-store。

    原版没有这两个文件：脚本由前端模块 `modules/CustomCssJS.js` 登录后取
    `/CustomCssJS/Scripts`，按「用户勾选 + forced_on」逐条 `new Function` 执行。
    这里留空壳只为让浏览器里残留的旧 index.html 不再拿到可执行内容。
    """
    want_css = request.url.path.lower().endswith(".css")
    return Response(
        content="" if want_css else "/* custom css/js is loaded by modules/CustomCssJS.js */\n",
        media_type=("text/css" if want_css else "application/javascript") + "; charset=utf-8",
        headers={"Cache-Control": "no-store, no-cache, must-revalidate",
                 "Pragma": "no-cache"},
    )
