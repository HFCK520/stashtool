"""AVDB 数据桥（`Plugins/AvdbMagicTools/*`）。

AVDB 插件的前端脚本是闭源的（上游只发 DLL，仓库无许可证声明），因此本仓库
**不分发**那些脚本；这里的端点只是本项目的服务端实现，供持有脚本的人使用。
注入走 **CustomCssJS 通道**（`{config}/customcssjs.json` → `/CustomCssJS/Scripts`）；
AVDB 插件自己的下发通道（`Client/Config|Script`）**不再提供**。

这里只保留脚本实际调用的数据端点。

AVDB（`Plugins/AvdbMagicTools/*`）：
- `Items/{id}/ExtraFanart` —— `{Images:[{ImageIndex,ImageTag}]}`
- `Client/ActorStills?Name=` / `Client/ActorStill?Name=&Index=` —— 演员写真索引/图

与 sjp 的差异（只换依赖，不改契约）：
- ExtraFanart 直接用本条目的 `BackdropImageTags`（stashtool 原生剧照=截图+动图
  预览），不再绕 avdb 的 R18 剧照库 —— 客户端拼的还是
  `Items/{id}/Images/Backdrop/{index}`，那条路由本来就有。
- 演员写真：索引走本地 avdb 的 jalbum 接口，地址与 key 都从数据桥读取，
  缺失=该项不可用，回空索引，绝不 500；图片由服务端
  `actors/jalbum/image-proxy` 代理原图（key 不出容器），失败回落演员头像。
"""
from __future__ import annotations

import base64
import logging
import re
import time
from collections import OrderedDict
from typing import Any, Dict, List, Optional
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response

from .. import bridge_store
from ..mapping import scene as scene_map
from ..runtime import stash_query

log = logging.getLogger("stashtool.emby.avdb")

router = APIRouter()

# 客户端缓存策略：能力描述/脚本/剧照索引都不许缓存（改脚本要立刻生效；
# 剧照条跟着条目版本走，缓存住会一直是旧的一批）。
_NO_STORE = {"Cache-Control": "no-store, no-cache"}


def _settings(request: Request):
    return request.app.state.settings


def _stash(request: Request):
    return request.app.state.stash


# --------------------------------------------------------------------------
# ① ExtraFanart（详情页「剧照」横条）
# --------------------------------------------------------------------------
#
# 客户端 ExtraFanartFeature 只认 `{Images:[{ImageIndex,ImageTag}]}`，再拿
# `apiClient.getImageUrl(id,{type:Backdrop,index})` 拼图 —— 也就是
# `Items/{id}/Images/Backdrop/{index}?tag=`（router.py 里已有）。
#
# 两种图源，与上游 sjp 同口径：
# 1. 本片有番号（scene.code / 文件名 / 标题里能抽到）→ 本地 avdb 的
#    `/articles/javdb-gallery`（R18 库优先、JavDB 兜底），tag 用
#    `avdb-<b64番号>`，图片由 `Items/{id}/Images/Backdrop/{i}?tag=avdb-…`
#    再回一次 avdb 取原图（key 不出容器）。第 0 张仍是本片动图预览。
# 2. 抽不到番号或 avdb 没有图 → 退回本条目原生 Backdrop（截图 + preview）。

_AVDB_TAG_PREFIX = "avdb-"
_AVDB_GALLERY_TTL = 1800
_AVDB_GALLERY_MISS_TTL = 300
_AVDB_GALLERY_CACHE_MAX = 500
_AVDB_GALLERY_CACHE: "OrderedDict[str, tuple]" = OrderedDict()

# 番号形态：`MSFH-010` / `AOZ-314Z` / `SSIS-001A`；前面不能粘字母（避免误吃标题里的词）
_JAV_CODE_RE = re.compile(
    r"(?<![A-Za-z])([A-Za-z]{2,6})[-_ ]?(\d{2,5})([A-Za-z])?(?![0-9])")
# 站点前缀（`4k688.com@`、`hhd800.com@`）
_SITE_PREFIX_RE = re.compile(r"^[^@\s]{2,40}@")


def _b64url(value: str) -> str:
    return base64.urlsafe_b64encode(value.encode("utf-8")).decode("ascii").rstrip("=")


def _unb64url(value: str) -> str:
    pad = "=" * (-len(value) % 4)
    try:
        return base64.urlsafe_b64decode(value + pad).decode("utf-8")
    except Exception:  # noqa: BLE001
        return ""


def _jav_candidates(texts) -> List[str]:
    """从若干文本里抽番号候选（保留出现顺序，带字母后缀的优先试）。"""
    out: List[str] = []
    seen = set()
    for text in texts:
        text = str(text or "").strip()
        if not text:
            continue
        cleaned = _SITE_PREFIX_RE.sub("", text)
        for m in _JAV_CODE_RE.finditer(cleaned):
            head = f"{m.group(1).upper()}-{m.group(2)}"
            codes = [head + m.group(3).upper(), head] if m.group(3) else [head]
            for code in codes:
                if code not in seen:
                    seen.add(code)
                    out.append(code)
        if len(out) >= 8:
            break
    return out[:8]


async def _scene_fanart_data(request: Request, item_id: str) -> Dict[str, Any]:
    """`scene-<id>` → {id, code, title, paths, files}；非场景返回 {}。"""
    item_id = (item_id or "").strip()
    if not item_id.startswith("scene-"):
        return {}
    raw = item_id.split("-", 1)[1]
    if not raw.isdigit():
        return {}
    data = await _stash(request).query(
        "query($id: ID!) { findScene(id: $id) { id code title "
        "paths { preview } files { path } } }", {"id": raw})
    return data.get("findScene") or {}


def _scene_code_texts(scene: Dict[str, Any]) -> List[str]:
    """抽番号用的文本：code 最准 → 各文件名主干 → 标题。"""
    texts: List[str] = []
    if scene.get("code"):
        texts.append(str(scene["code"]))
    for item in scene.get("files") or []:
        path = str((item or {}).get("path") or "")
        if path:
            name = path.rsplit("/", 1)[-1]
            texts.append(name.rsplit(".", 1)[0])
    if scene.get("title"):
        texts.append(str(scene["title"]))
    return texts


async def _avdb_gallery(settings, code: str) -> List[str]:
    """番号 → avdb 剧照列表（同源相对路径），命中缓存 30 分钟、空结果 5 分钟。"""
    code = (code or "").strip().upper()
    base, api_key = _avdb_api_url(settings), _avdb_api_key(settings)
    if not code or not base or not api_key:
        return []
    now = time.time()
    hit = _AVDB_GALLERY_CACHE.get(code)
    if hit and now - hit[0] < (_AVDB_GALLERY_TTL if hit[1] else _AVDB_GALLERY_MISS_TTL):
        _AVDB_GALLERY_CACHE.move_to_end(code)
        return hit[1]
    images: List[str] = []
    try:
        # avdb 冷查询要并行下载/校验 20 张剧照（实测 11s+，个别更久），
        # 超时按 40s 给足，免得把「慢」记成「没有」。
        async with httpx.AsyncClient(timeout=40.0, verify=False) as client:
            resp = await client.get(
                f"{base}/api/v1/articles/javdb-gallery",
                params={"number": code, "existing_stills": 0, "force": 1},
                headers={"X-API-Key": api_key})
        payload = resp.json() if resp.status_code == 200 else {}
        data = (payload or {}).get("data") or {}
        images = [p for p in (data.get("images") or []) if isinstance(p, str)]
        if not images and data.get("reason"):
            log.debug("avdb gallery %s: empty (%s)", code, data.get("reason"))
    except Exception as exc:  # noqa: BLE001
        log.debug("avdb gallery %s failed: %s", code, exc)
        return hit[1] if hit else []
    if len(_AVDB_GALLERY_CACHE) > _AVDB_GALLERY_CACHE_MAX:
        _AVDB_GALLERY_CACHE.clear()
    _AVDB_GALLERY_CACHE[code] = (now, images)
    return images


async def avdb_backdrop_image(request: Request, tag: str, index: int):
    """`Items/{id}/Images/Backdrop/{i}?tag=avdb-<b64番号>` → avdb 原图。

    返回 None 表示不是 avdb 图（调用方继续走原生 Backdrop 逻辑）。
    """
    if not tag.startswith(_AVDB_TAG_PREFIX):
        return None
    code = _unb64url(tag[len(_AVDB_TAG_PREFIX):])
    if not code:
        return None
    images = await _avdb_gallery(_settings(request), code)
    if index < 0 or index >= len(images):
        return None
    base, api_key = _avdb_api_url(_settings(request)), _avdb_api_key(_settings(request))
    path = images[index]
    if not path.startswith("/"):
        path = "/" + path
    try:
        async with httpx.AsyncClient(timeout=25.0, verify=False) as client:
            resp = await client.get(f"{base}{path}", headers={"X-API-Key": api_key})
    except Exception as exc:  # noqa: BLE001
        log.debug("avdb still fetch %s#%s failed: %s", code, index, exc)
        return None
    if resp.status_code != 200 or not resp.content:
        return None
    return Response(content=resp.content,
                    media_type=(resp.headers.get("content-type") or "image/jpeg"),
                    headers={"Cache-Control": "public, max-age=86400"})


@router.get("/Plugins/AvdbMagicTools/Items/{item_id}/ExtraFanart")
async def avdb_extrafanart(item_id: str, request: Request):
    """`Plugins/AvdbMagicTools/Items/{id}/ExtraFanart` —— 影片剧照。"""
    scene: Dict[str, Any] = {}
    tags: List[str] = []
    try:
        scene = await _scene_fanart_data(request, item_id)
        tags = _backdrop_tags_from(scene, item_id)
    except Exception as exc:  # noqa: BLE001  —— 取不到就给空列表，别 500
        log.debug("extrafanart tags for %s failed: %s", item_id, exc)

    try:
        for code in _jav_candidates(_scene_code_texts(scene)):
            gallery = await _avdb_gallery(_settings(request), code)
            if not gallery:
                continue
            tag = _AVDB_TAG_PREFIX + _b64url(code)
            items = [{"ImageIndex": index, "ImageTag": tag}
                     for index in range(len(gallery))]
            # 第 0 张仍是本片动图预览（上游 sjp 同），后面才是 avdb 剧照
            for index, native in enumerate(tags):
                if str(native).endswith("-prev"):
                    items.insert(0, {"ImageIndex": index, "ImageTag": native})
                    break
            return JSONResponse({"Images": items, "Pending": False},
                                headers=_NO_STORE)
    except Exception as exc:  # noqa: BLE001
        log.debug("extrafanart avdb gallery for %s failed: %s", item_id, exc)

    images = [{"ImageIndex": index, "ImageTag": tag}
              for index, tag in enumerate(tags) if tag]
    return JSONResponse({"Images": images, "Pending": False}, headers=_NO_STORE)


async def _backdrop_tags(request: Request, item_id: str) -> List[str]:
    """场景 → 与详情 DTO 完全同序的 BackdropImageTags。"""
    scene = await _scene_fanart_data(request, item_id)
    return _backdrop_tags_from(scene, item_id)


def _backdrop_tags_from(scene: Dict[str, Any], item_id: str) -> List[str]:
    """`format_jellyfin_item` 的规则（mapping/scene.py）：`b{id}`；有 preview 时
    追加 `b{id}-prev`，`BACKDROP_WEBP_FIRST` 打开则把它放到 index 0。"""
    if not scene:
        return []
    raw = str(item_id or "").split("-", 1)[-1]
    sid = str(scene.get("id") or raw)
    tags = [f"b{sid}"]
    preview = (scene.get("paths") or {}).get("preview")
    if preview:
        if _webp_first():
            tags = [f"b{sid}-prev", tags[0]]
        else:
            tags.append(f"b{sid}-prev")
    return tags


def _webp_first() -> bool:
    loader = getattr(scene_map, "_load_backdrop_webp_first", None)
    if loader is None:
        return False
    try:
        return bool(loader())
    except Exception:  # noqa: BLE001
        return False


# --------------------------------------------------------------------------
# ② 演员写真（Client/ActorStills + ActorStill）
# --------------------------------------------------------------------------
#
# 客户端要 `{Items:[{Original,Width,Height}]}`，`Original` 必须是同源相对路径。
# 索引来自本地 avdb 的 `actors/jalbum/photos`（按名字缓存半小时）；数据桥未配置
# 或上游不可用时回空索引，绝不 500。
# 图片本身走 Stash 的 performer 图（客户端不接触 avdb 的 key）。

_AVDB_STILLS_TTL = 1800
_AVDB_STILLS_CACHE: Dict[str, tuple] = {}
_AVDB_STILLS_CACHE_MAX = 300


def _avdb_api_url(settings) -> str:
    """来自一体化「数据桥」里的 avdb 条目。"""
    return bridge_store.value(settings, "avdb", "base").rstrip("/")


def _avdb_api_key(settings) -> str:
    return bridge_store.value(settings, "avdb", "key")


async def _jalbum_photos(settings, name: str) -> List[str]:
    """演员写真列表（avdb `actors/jalbum/photos`），按名字缓存半小时。"""
    name = (name or "").strip()
    base, api_key = _avdb_api_url(settings), _avdb_api_key(settings)
    if not name or not base or not api_key:
        return []
    now = time.time()
    # 缓存键带上接口地址：在「数据桥」里换 base / 停用条目后立刻换新结果
    cache_key = f"{base}\x00{name.lower()}"
    hit = _AVDB_STILLS_CACHE.get(cache_key)
    if hit and now - hit[0] < _AVDB_STILLS_TTL:
        return hit[1]
    urls: List[str] = []
    try:
        async with httpx.AsyncClient(timeout=15.0, verify=False) as client:
            resp = await client.get(f"{base}/api/v1/actors/jalbum/photos",
                                    params={"names": name, "thumbnail_width": 320},
                                    headers={"X-API-Key": api_key})
        payload = resp.json() if resp.status_code == 200 else {}
        urls = [u for u in (((payload or {}).get("data") or {}).get("images") or [])
                if isinstance(u, str)]
    except Exception as exc:  # noqa: BLE001
        log.debug("avdb jalbum photos failed for %s: %s", name, exc)
        return hit[1] if hit else []
    if len(_AVDB_STILLS_CACHE) > _AVDB_STILLS_CACHE_MAX:
        _AVDB_STILLS_CACHE.clear()
    _AVDB_STILLS_CACHE[cache_key] = (now, urls)
    return urls


async def _performer_by_name(request: Request, name: str) -> Optional[Dict[str, Any]]:
    """演员名 → Stash performer（先精确，再模糊取第一条）。"""
    name = (name or "").strip()
    if not name:
        return None
    try:
        data = await _stash(request).query(
            "query($n: String!) { findPerformers("
            "performer_filter: {name: {value: $n, modifier: EQUALS}}) "
            "{ performers { id name image_path } } }", {"n": name})
        performers = (data.get("findPerformers") or {}).get("performers") or []
        if performers:
            return performers[0]
        data = await _stash(request).query(
            "query($n: String!) { findPerformers(filter: {q: $n, per_page: 5}) "
            "{ performers { id name image_path } } }", {"n": name})
        performers = (data.get("findPerformers") or {}).get("performers") or []
        return performers[0] if performers else None
    except Exception as exc:  # noqa: BLE001
        log.debug("performer lookup for %s failed: %s", name, exc)
        return None


def _still_name_index(request: Request) -> tuple:
    params = request.query_params
    name = (params.get("Name") or params.get("name") or "").strip()
    try:
        index = int(params.get("Index") or params.get("index") or "-1")
    except (TypeError, ValueError):
        index = -1
    return name, index


@router.get("/Plugins/AvdbMagicTools/Client/ActorStills")
async def avdb_actor_stills(request: Request):
    """`Client/ActorStills?Name=` —— 演员写真索引（同源相对路径 + 宽高占位）。"""
    params = request.query_params
    name = (params.get("Name") or params.get("name") or "").strip()
    urls = await _jalbum_photos(_settings(request), name) if name else []
    quoted = quote(name, safe="")
    items = [{"Original": f"Plugins/AvdbMagicTools/Images/ActorStill"
                          f"?Name={quoted}&Index={index}",
              "Width": 0, "Height": 0} for index in range(len(urls))]
    return JSONResponse({"Items": items, "TotalRecordCount": len(items)},
                        headers=_NO_STORE)


async def _jalbum_image(settings, name: str, index: int) -> Optional[Dict[str, Any]]:
    """写真原图（avdb `actors/jalbum/image-proxy` 服务端取，API Key 不出容器）。"""
    base, api_key = _avdb_api_url(settings), _avdb_api_key(settings)
    if not name or not base or not api_key:
        return None
    urls = await _jalbum_photos(settings, name)
    if index < 0 or index >= len(urls) or not urls[index]:
        return None
    try:
        async with httpx.AsyncClient(timeout=20.0, verify=False) as client:
            resp = await client.get(f"{base}/api/v1/actors/jalbum/image-proxy",
                                    params={"url": urls[index]},
                                    headers={"X-API-Key": api_key})
        if resp.status_code != 200 or not resp.content:
            return None
        return {
            "body": resp.content,
            "content_type": (resp.headers.get("content-type")
                             or "image/jpeg").split(";")[0],
        }
    except Exception as exc:  # noqa: BLE001
        log.debug("avdb jalbum image failed for %s#%s: %s", name, index, exc)
        return None


async def _performer_image(request: Request, name: str) -> Optional[Dict[str, Any]]:
    """回落：演员头像（avdb 写真不可用时保证格子不全空）。"""
    performer = await _performer_by_name(request, name)
    if not performer or not performer.get("image_path"):
        return None
    try:
        return await _stash(request).fetch_image(
            f"/performer/{performer['id']}/image")
    except Exception as exc:  # noqa: BLE001
        log.debug("performer image for %s failed: %s", name, exc)
        return None


@router.get("/Plugins/AvdbMagicTools/Images/ActorStill")
@router.get("/Plugins/AvdbMagicTools/Client/ActorStill")
async def avdb_actor_still(request: Request):
    """`ActorStill?Name=&Index=` —— 写真图片（上游 avdb 原图，回落演员头像）。"""
    name, index = _still_name_index(request)
    if not name or index < 0:
        return Response(status_code=404)
    urls = await _jalbum_photos(_settings(request), name)
    if index >= len(urls):        # 上游不可用（空列表）时同样是 404
        return Response(status_code=404)
    data = await _jalbum_image(_settings(request), name, index)
    if not data:
        data = await _performer_image(request, name)
    if not data:
        return Response(status_code=404)
    return Response(content=data["body"],
                    media_type=data.get("content_type") or "image/jpeg",
                    headers={"Cache-Control": "public, max-age=86400"})


