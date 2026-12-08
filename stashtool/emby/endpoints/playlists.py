"""播放列表（Jellyfin Playlists 面），背后是 Stash 标签命名空间。

`PLAYLIST_PARENT_TAG`（默认 Playlists）是命名空间：它下面每个子标签=一个播放列表，
带该标签的场景=列表条目。每个写操作都先确认「这个标签确实是 PLAYLIST_PARENT_TAG 的子标签」，
避免误改用户自己的标签。

移植自 sjp `endpoints/playlists.py`（只换依赖，逻辑与键集照抄）：
- 数据源 `..runtime.stash_query`（返回 `{"data": ...}`）
- 父标签配置读 `settings.PLAYLIST_PARENT_TAG`（缺省回落 `runtime`）
- 条目 DTO 用 `..mapping.scene.format_jellyfin_item`

约定
- id 形态 `playlist-<tag id>`；上游也接受纯数字或补零 GUID（见 `_strip_playlist_prefix`）
- 父标签不存在 / 标签不存在 → 404 或空列表，**不抛 500**
- 创建播放列表 = 在父标签下建子标签；删除 = 删该子标签（Stash 会自动从场景上摘掉）
"""
from __future__ import annotations

import json as _json
import logging
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response

from .. import runtime
from ..mapping.genre import genre_allowed_names, invalidate_playlist_tag_names
from ..mapping.image_policy import playlist_item_type
from ..mapping.scene import format_jellyfin_item
from ..mapping.user import build_user_dto
from ..runtime import stash_query
from ...stash.tags import get_or_create_tag, invalidate

log = logging.getLogger("stashtool.emby")

router = APIRouter()

# ------------------------------------------------------------------ 标签解析
#
# 父标签名（默认 Playlists）可能只作为**别名**挂在标签上：本机的「播放列表」标签
# 就带着别名 Playlist/Playlists。只按 name 查会误判不存在，接着 tagCreate 又撞
# 别名唯一约束，所以父标签解析要连别名一起看。取/建标签本身仍用 stash/tags.py。

async def _tag_id_by_name_or_alias(tag_name: str) -> str:
    """按 name 或 alias 精确匹配标签，返回 id；没有则回 ""。"""
    name = (tag_name or "").strip()
    if not name:
        return ""
    key = name.lower()

    def _hit(tag: Dict[str, Any]) -> bool:
        if (tag.get("name") or "").strip().lower() == key:
            return True
        return any((a or "").strip().lower() == key for a in (tag.get("aliases") or []))

    for query, variables in (
        ("query FindTagByAlias($n: String!) { findTags("
         "tag_filter: {aliases: {value: $n, modifier: EQUALS}}) "
         "{ tags { id name aliases } } }", {"n": name}),
        ("query FindTags($q: String!) { findTags(filter: {q: $q, per_page: 50}) "
         "{ tags { id name aliases } } }", {"q": name}),
    ):
        try:
            res = await stash_query(query, variables)
        except Exception as exc:  # noqa: BLE001 —— 查不到不该 500
            log.debug("按名/别名查标签 %s 失败: %s", name, exc)
            continue
        for tag in (((res or {}).get("data") or {}).get("findTags") or {}).get("tags") or []:
            if _hit(tag):
                return tag["id"]
    return ""


async def _parent_tag_id(request: Request) -> str:
    """父标签 id；需要时创建。返回 "" 表示功能关闭或创建失败。"""
    name = _parent_name(request)
    if not name:
        return ""
    tag_id = await _tag_id_by_name_or_alias(name) or (await get_or_create_tag(name) or "")
    if not tag_id:
        return ""
    # 缓存里的 id 可能已被外部删掉：确认存在，否则清缓存重建
    try:
        res = await stash_query(
            "query ParentExists($id: ID!) { findTag(id: $id) { id } }", {"id": tag_id})
        if ((res or {}).get("data") or {}).get("findTag"):
            return tag_id
    except Exception as exc:  # noqa: BLE001
        log.debug("校验播放列表父标签失败: %s", exc)
        return tag_id
    invalidate(name)
    return await _tag_id_by_name_or_alias(name) or (await get_or_create_tag(name) or "")

# 场景字段：format_jellyfin_item 要读的键都在这里（超集无害）
_SCENE_FIELDS = (
    "id title code date details play_count resume_time last_played_at "
    "files { path basename duration size video_codec audio_codec width height frame_rate bit_rate } "
    "studio { id name tags { name id } parent_studio { id name tags { name id } } } "
    "tags { name id } performers { name id image_path } "
    "captions { language_code caption_type } created_at updated_at "
    "url urls stash_ids { endpoint stash_id } paths { preview }"
)


# ------------------------------------------------------------------ 参数解析

def _parent_name(request: Request) -> str:
    """当前生效的播放列表父标签名（settings 优先，回落 runtime）。"""
    try:
        name = request.app.state.settings.get("PLAYLIST_PARENT_TAG")
    except Exception:  # noqa: BLE001 —— 配置读不到不该 500
        name = ""
    return str(name or runtime.PLAYLIST_PARENT_TAG or "").strip()


def _strip_playlist_prefix(raw: str) -> str:
    """接受 `playlist-NNN` / `NNN` / 补零 GUID，返回纯数字标签 id。"""
    if not raw:
        return ""
    if raw.startswith("playlist-"):
        return raw[len("playlist-"):]
    if "-" in raw:
        # 补零 GUID：去掉分隔符与前导零
        digits = raw.replace("-", "").lstrip("0")
        return digits or "0"
    return raw


def _split_csv_ids(raw: str) -> List[str]:
    """拆 Jellyfin 的 ids/entryIds 逗号列表，去掉 scene- 前缀与 GUID 补零。"""
    if not raw:
        return []
    out: List[str] = []
    for piece in raw.split(","):
        s = piece.strip()
        if not s:
            continue
        if s.startswith("scene-"):
            s = s[len("scene-"):]
        elif "-" in s:
            s = s.replace("-", "").lstrip("0") or "0"
        out.append(s)
    return out


def _param(request: Request, *names: str, default: str = "") -> str:
    """按顺序取第一个存在的查询参数（大小写写法都认）。"""
    for name in names:
        value = request.query_params.get(name)
        if value is not None:
            return value
    return default


def _int_param(request: Request, *names: str, default: int = 0) -> int:
    raw = _param(request, *names)
    if raw == "":
        return default
    try:
        return int(str(raw).strip())
    except (TypeError, ValueError):
        return default


async def _json_body(request: Request) -> Dict[str, Any]:
    """读 JSON body；空 body / 非对象 / 坏 JSON 一律回 {}（客户端常发无体请求）。"""
    try:
        raw = await request.body()
    except Exception:  # noqa: BLE001
        return {}
    if not raw:
        return {}
    try:
        payload = _json.loads(raw)
    except Exception:  # noqa: BLE001
        return {}
    return payload if isinstance(payload, dict) else {}


def _as_id_list(value: Any) -> List[str]:
    """把 body 里的 Ids（列表或逗号串）统一成字符串列表。"""
    if isinstance(value, (list, tuple)):
        pieces = [str(v) for v in value if v]
    elif isinstance(value, str):
        pieces = value.split(",")
    else:
        return []
    out: List[str] = []
    for piece in pieces:
        out.extend(_split_csv_ids(piece))
    return out


async def _request_scene_ids(request: Request, *body_keys: str) -> List[str]:
    """场景 id 来源：查询参数（ids/Ids/entryIds/EntryIds）+ JSON body。"""
    ids = _split_csv_ids(_param(request, "ids", "Ids", "entryIds", "EntryIds"))
    if ids:
        return ids
    body = await _json_body(request)
    for key in body_keys or ("Ids", "ids", "EntryIds", "entryIds"):
        if body.get(key):
            ids = _as_id_list(body.get(key))
            if ids:
                return ids
    return []


# ------------------------------------------------------------------ 标签层

async def _tag_record(tag_id: str) -> Optional[Dict[str, Any]]:
    """取标签行；不存在回 None。"""
    if not tag_id:
        return None
    res = await stash_query(
        "query PlaylistTag($id: ID!) { findTag(id: $id) { id name scene_count image_path parents { id } } }",
        {"id": tag_id})
    return ((res or {}).get("data") or {}).get("findTag")


async def _is_playlist_tag(tag_id: str, parent_id: str) -> bool:
    """仅当该标签的父标签是播放列表父标签时返回 True。

    所有写操作的第一道闸：防止按 id 误改用户自己的标签。
    """
    if not tag_id or not parent_id:
        return False
    tag = await _tag_record(tag_id)
    if not tag:
        return False
    return any((p or {}).get("id") == parent_id for p in (tag.get("parents") or []))


async def _attach_tag(scene_id: str, tag_id: str) -> bool:
    """给场景补 tag_id，保留原有标签。场景不存在时静默跳过。"""
    res = await stash_query(
        "query FindScene($id: ID!) { findScene(id: $id) { id tags { id } } }",
        {"id": scene_id})
    scene = ((res or {}).get("data") or {}).get("findScene")
    if not scene:
        return False
    existing = [t["id"] for t in scene.get("tags") or [] if t.get("id") != tag_id]
    existing.append(tag_id)
    await stash_query(
        "mutation SceneUpdate($input: SceneUpdateInput!) { sceneUpdate(input: $input) { id } }",
        {"input": {"id": scene_id, "tag_ids": existing}})
    return True


async def _detach_tag(scene_id: str, tag_id: str) -> bool:
    """从场景上摘掉 tag_id，保留其它标签。场景不存在时静默跳过。"""
    res = await stash_query(
        "query FindScene($id: ID!) { findScene(id: $id) { id tags { id } } }",
        {"id": scene_id})
    scene = ((res or {}).get("data") or {}).get("findScene")
    if not scene:
        return False
    existing = [t["id"] for t in scene.get("tags") or [] if t.get("id") != tag_id]
    await stash_query(
        "mutation SceneUpdate($input: SceneUpdateInput!) { sceneUpdate(input: $input) { id } }",
        {"input": {"id": scene_id, "tag_ids": existing}})
    return True


async def _child_tags(parent_id: str, name: str = "") -> List[Dict[str, Any]]:
    """父标签的子标签（可按名字精确筛选）。"""
    args = "$pid: [ID!]"
    variables: Dict[str, Any] = {"pid": [parent_id]}
    name_filter = ""
    if name:
        args += ", $name: String!"
        variables["name"] = name
        name_filter = " name: {value: $name, modifier: EQUALS},"
    query = (f"query PlaylistChildren({args}) {{ findTags("
             f"tag_filter: {{parents: {{value: $pid, modifier: INCLUDES}},{name_filter}}},"
             f" filter: {{per_page: -1}}) {{ count tags {{ id name scene_count image_path }} }} }}")
    res = await stash_query(query, variables)
    return (((res or {}).get("data") or {}).get("findTags") or {}).get("tags") or []


async def _create_playlist_tag(name: str, parent_id: str) -> str:
    """在 parent_id 下建子标签；重名时复用已存在的同名子标签。"""
    try:
        res = await stash_query(
            "mutation TagCreate($input: TagCreateInput!) { tagCreate(input: $input) { id name } }",
            {"input": {"name": name, "parent_ids": [parent_id]}})
        tag = ((res or {}).get("data") or {}).get("tagCreate")
        if tag and tag.get("id"):
            return tag["id"]
    except Exception as exc:  # noqa: BLE001 —— 多半是重名冲突，下面复用
        log.debug("tagCreate(%s) 失败: %s", name, exc)
    for tag in await _child_tags(parent_id, name):
        if (tag.get("name") or "").strip().lower() == name.strip().lower():
            return tag["id"]
    return ""


async def included_in_playlists(request: Request,
                                scene_ids: List[str]) -> List[Dict[str, Any]]:
    """给定场景 id，反查包含它们的播放列表（详情页「所属合集」用）。

    只读：父标签按 name/别名查，**不创建**（`_parent_tag_id` 会 tagCreate，
    详情页这种纯读路径不能有副作用）。场景身上挂着父标签的子标签 = 属于该播放列表。
    """
    parent_id = await _tag_id_by_name_or_alias(_parent_name(request))
    if not parent_id or not scene_ids:
        return []
    try:
        res = await stash_query(
            "query ScenesPlaylists($ids: [ID!]) { findScenes("
            "ids: $ids, filter: {per_page: -1}) { scenes { id tags {"
            " id name scene_count image_path parents { id } } } } }",
            {"ids": list(scene_ids)})
    except Exception as exc:  # noqa: BLE001 —— 详情页反查失败不该 500
        log.debug("反查播放列表失败: %s", exc)
        return []
    scenes = (((res or {}).get("data") or {}).get("findScenes") or {}).get("scenes") or []
    seen: Dict[str, Dict[str, Any]] = {}
    for scene in scenes:
        for tag in scene.get("tags") or []:
            if any((p or {}).get("id") == parent_id for p in (tag.get("parents") or [])):
                seen[tag["id"]] = tag
    item_type = playlist_item_type(request)
    return [_playlist_item(tag, item_type=item_type) for tag in seen.values()]


def _playlist_item(tag: Dict[str, Any], item_type: str = "Playlist") -> Dict[str, Any]:
    """Stash 标签行 → Jellyfin 播放列表磁贴。

    item_type = Playlist（原生客户端）/ BoxSet（兼容客户端，靠文件夹视图进）。
    ImageTags 恒给：海报由 images 端点按需渲染，不看标签有没有上传图。
    """
    pid = f"playlist-{tag['id']}"
    count = int(tag.get("scene_count") or 0)
    out: Dict[str, Any] = {
        "Name": tag.get("name") or "Untitled",
        "Id": pid,
        "ServerId": runtime.SERVER_ID,
        "Type": item_type,
        "IsFolder": True,
        "ChildCount": count,
        "RecursiveItemCount": count,
        "PrimaryImageAspectRatio": 0.6667,
        "ImageTags": {"Primary": "img"},
        "ImageBlurHashes": {"Primary": {"img": "000000"}},
        "BackdropImageTags": [],
    }
    if item_type == "Playlist":
        out["MediaType"] = "Video"  # 原生播放列表 UI 要 MediaType
    else:
        out["CollectionType"] = "movies"  # BoxSet 要 CollectionType 才进得去
    return out


# ------------------------------------------------------------------ 列表体

async def list_playlists(request: Request, start_index: int = 0, limit: int = 0) -> Dict[str, Any]:
    """全部播放列表（父标签的子标签），Jellyfin 列表形状。

    给 items 端点的 ParentId=<...>-playlists 用；父标签缺失时回空列表。
    """
    parent_id = await _parent_tag_id(request)
    empty = {"Items": [], "TotalRecordCount": 0, "StartIndex": start_index}
    if not parent_id:
        return empty

    item_type = playlist_item_type(request)
    limit = max(1, min(limit or runtime.DEFAULT_PAGE_SIZE, runtime.MAX_PAGE_SIZE))
    try:
        query = ("query Playlists($pid: [ID!]) { findTags("
                 "tag_filter: {parents: {value: $pid, modifier: INCLUDES}},"
                 "filter: {per_page: -1, sort: \"name\", direction: ASC})"
                 " { count tags { id name scene_count image_path } } }")
        res = await stash_query(query, {"pid": [parent_id]})
        data = ((res or {}).get("data") or {}).get("findTags") or {}
        tags = data.get("tags") or []
        all_items = [_playlist_item(t, item_type=item_type) for t in tags]
        return {
            "Items": all_items[start_index:start_index + limit],
            "TotalRecordCount": int(data.get("count") or len(all_items)),
            "StartIndex": start_index,
        }
    except Exception as exc:  # noqa: BLE001
        log.error("播放列表列表失败: %s", exc)
        return empty


async def get_playlist_item(request: Request, tag_id: str) -> Dict[str, Any]:
    """单个播放列表的磁贴 DTO；不是播放列表就回 {}。"""
    parent_id = await _parent_tag_id(request)
    if not await _is_playlist_tag(tag_id, parent_id):
        return {}
    tag = await _tag_record(tag_id)
    if not tag:
        return {}
    return _playlist_item(tag, item_type=playlist_item_type(request))


# ------------------------------------------------------------------ POST /Playlists

@router.post("/Playlists")
@router.post("/Playlists/")
async def endpoint_create_playlist(request: Request):
    """`POST /Playlists` —— 建播放列表（父标签下建子标签）并挂上给定场景。

    参数照 sjp 取查询串（name/ids），另外兼容 Emby 的 JSON body
    （{"Name","Ids","MediaType"}，即 CreatePlaylistDto）。
    """
    parent_name = _parent_name(request)
    if not parent_name:
        log.warning("POST /Playlists: 播放列表功能已关闭（PLAYLIST_PARENT_TAG 为空）")
        return JSONResponse({"error": "Playlists disabled"}, status_code=400)

    body = await _json_body(request)
    name = (_param(request, "name", "Name") or str(body.get("Name") or body.get("name") or "")).strip()
    if not name:
        return JSONResponse({"error": "Missing name"}, status_code=400)

    ids_raw = _param(request, "ids", "Ids")
    scene_ids = _split_csv_ids(ids_raw) if ids_raw else _as_id_list(body.get("Ids") or body.get("ids"))

    parent_id = await _parent_tag_id(request)
    if not parent_id:
        log.error("POST /Playlists: 无法解析/创建父标签 %s", parent_name)
        return JSONResponse({"error": "Failed to ensure parent tag"}, status_code=404)

    try:
        tag_id = await _create_playlist_tag(name, parent_id)
        if not tag_id:
            # 名字可能被父标签以外的标签占了（Stash 标签名唯一），明确回 409
            return JSONResponse({"error": "Tag creation failed"}, status_code=409)

        attached = 0
        for sid in scene_ids:
            if await _attach_tag(sid, tag_id):
                attached += 1

        invalidate(name)
        invalidate_playlist_tag_names()
        guid = f"playlist-{tag_id}"
        log.info("创建播放列表 %s (%s)，%d 个场景", name, guid, attached)
        return JSONResponse({"Id": guid})
    except Exception as exc:  # noqa: BLE001
        log.error("POST /Playlists 失败: %s", exc)
        return JSONResponse({"error": str(exc)}, status_code=500)


# ------------------------------------------------------------------ GET /Playlists/{id}

@router.get("/Playlists/{playlist_id}")
async def endpoint_get_playlist(playlist_id: str, request: Request):
    """`GET /Playlists/{id}` —— 播放列表元信息（OpenAccess / Shares / ItemIds）。

    单用户代理：OpenAccess 恒 false、Shares 恒 []。Infuse 打开「编辑」面板会拉它。
    """
    tag_id = _strip_playlist_prefix(playlist_id)
    parent_id = await _parent_tag_id(request)
    if not tag_id or not await _is_playlist_tag(tag_id, parent_id):
        return JSONResponse({"error": "Not a playlist"}, status_code=404)
    try:
        tag = await _tag_record(tag_id)
        if not tag:
            return JSONResponse({"error": "Not a playlist"}, status_code=404)
        res = await stash_query(
            "query PlaylistMeta($tid: [ID!]) { findScenes("
            "scene_filter: {tags: {value: $tid, modifier: INCLUDES}},"
            "filter: {per_page: -1, sort: \"updated_at\", direction: DESC})"
            " { scenes { id } } }",
            {"tid": [tag_id]})
        scenes = (((res or {}).get("data") or {}).get("findScenes") or {}).get("scenes") or []
        item_ids = [f"scene-{s['id']}" for s in scenes]
        return JSONResponse({
            "Id": f"playlist-{tag_id}",
            "Name": tag.get("name") or "Untitled",
            "MediaType": "Video",
            "OpenAccess": False,
            "Shares": [],
            "ItemIds": item_ids,
        })
    except Exception as exc:  # noqa: BLE001
        log.error("GET /Playlists/%s 失败: %s", playlist_id, exc)
        return JSONResponse({"Id": f"playlist-{tag_id}", "Name": "Untitled",
                             "OpenAccess": False, "Shares": [], "ItemIds": []})


# ------------------------------------------------------------------ POST /Playlists/{id}

@router.post("/Playlists/{playlist_id}")
async def endpoint_update_playlist(playlist_id: str, request: Request):
    """`POST /Playlists/{id}` —— UpdatePlaylist，按 body 里的 Name 重命名标签。

    Ids / Users / IsPublic 一律收下不处理（单用户代理没有权限模型）。
    """
    tag_id = _strip_playlist_prefix(playlist_id)
    parent_id = await _parent_tag_id(request)
    if not tag_id or not await _is_playlist_tag(tag_id, parent_id):
        return JSONResponse({"error": "Not a playlist"}, status_code=404)

    body = await _json_body(request)
    new_name = str(_param(request, "name", "Name") or body.get("Name") or body.get("name") or "").strip()
    if not new_name:
        return JSONResponse({})  # 无事可做也算成功

    try:
        old = await _tag_record(tag_id)
        await stash_query(
            "mutation TagUpdate($input: TagUpdateInput!) { tagUpdate(input: $input) { id name } }",
            {"input": {"id": tag_id, "name": new_name}})
        invalidate(new_name)
        if old and old.get("name"):
            invalidate(old["name"])
        invalidate_playlist_tag_names()
        log.info("播放列表改名 playlist-%s → %s", tag_id, new_name)
        return JSONResponse({})
    except Exception as exc:  # noqa: BLE001
        log.error("POST /Playlists/%s 失败: %s", playlist_id, exc)
        return JSONResponse({"error": str(exc)}, status_code=500)


# ------------------------------------------------------------------ DELETE /Items/{id}

@router.delete("/Items/{item_id}")
async def endpoint_delete_playlist(item_id: str, request: Request):
    """`DELETE /Items/{id}`（仅 playlist- 前缀）—— 删播放列表底下的子标签。

    非 playlist id 回 405，避免把场景/演员的删除请求在这里吃掉。
    """
    if not item_id.startswith("playlist-"):
        return JSONResponse({"error": "Deletion not supported for this item type"}, status_code=405)
    tag_id = _strip_playlist_prefix(item_id)
    parent_id = await _parent_tag_id(request)
    if not tag_id or not await _is_playlist_tag(tag_id, parent_id):
        return JSONResponse({"error": "Not a playlist"}, status_code=404)
    try:
        tag = await _tag_record(tag_id)
        await stash_query(
            "mutation TagDestroy($input: TagDestroyInput!) { tagDestroy(input: $input) }",
            {"input": {"id": tag_id}})
        if tag and tag.get("name"):
            invalidate(tag["name"])
        invalidate_playlist_tag_names()
        log.info("删除播放列表 playlist-%s", tag_id)
        return Response(status_code=204)
    except Exception as exc:  # noqa: BLE001
        log.error("DELETE /Items/%s 失败: %s", item_id, exc)
        return JSONResponse({"error": str(exc)}, status_code=500)


# ------------------------------------------------------------------ /Playlists/{id}/Items

@router.get("/Playlists/{playlist_id}/Items")
@router.get("/Playlists/{playlist_id}/Items/")
async def endpoint_playlist_items(playlist_id: str, request: Request):
    """`GET /Playlists/{id}/Items` —— 带该标签的场景，按 updated_at 倒序分页。"""
    tag_id = _strip_playlist_prefix(playlist_id)
    start_index = max(0, _int_param(request, "startIndex", "StartIndex", default=0))
    parent_id = await _parent_tag_id(request)
    if not tag_id or not await _is_playlist_tag(tag_id, parent_id):
        # 不是播放列表：空列表（客户端对 404 会整块空白）
        return JSONResponse({"Items": [], "TotalRecordCount": 0, "StartIndex": start_index})

    limit = _int_param(request, "limit", "Limit", default=runtime.DEFAULT_PAGE_SIZE)
    limit = max(1, min(limit, runtime.MAX_PAGE_SIZE))
    page = start_index // limit + 1

    try:
        # format_jellyfin_item 同步读 Genre 快照，先预热
        try:
            await genre_allowed_names()
        except Exception as exc:  # noqa: BLE001
            log.debug("genre 快照预热失败: %s", exc)

        query = f"""query PlaylistScenes($tid: [ID!], $page: Int!, $per_page: Int!) {{
            findScenes(
                scene_filter: {{tags: {{value: $tid, modifier: INCLUDES}}}},
                filter: {{page: $page, per_page: $per_page, sort: "updated_at", direction: DESC}}
            ) {{
                count
                scenes {{ {_SCENE_FIELDS} }}
            }}
        }}"""
        res = await stash_query(query, {"tid": [tag_id], "page": page, "per_page": limit})
        data = (((res or {}).get("data") or {}).get("findScenes") or {})
        items: List[Dict[str, Any]] = []
        for scene in data.get("scenes") or []:
            item = format_jellyfin_item(scene, parent_id=f"playlist-{tag_id}")
            # PlaylistItemId：Jellyfin 用它标记「列表里的一行」。标签对场景唯一，
            # 所以场景 id 就能唯一标识一行，DELETE ?entryIds= 也能原样回传。
            item["PlaylistItemId"] = item.get("Id")
            item["ParentId"] = f"playlist-{tag_id}"
            items.append(item)
        return JSONResponse({
            "Items": items,
            "TotalRecordCount": int(data.get("count") or len(items)),
            "StartIndex": start_index,
        })
    except Exception as exc:  # noqa: BLE001
        log.error("GET /Playlists/%s/Items 失败: %s", playlist_id, exc)
        return JSONResponse({"Items": [], "TotalRecordCount": 0, "StartIndex": start_index})


@router.post("/Playlists/{playlist_id}/Items")
@router.post("/Playlists/{playlist_id}/Items/")
async def endpoint_playlist_add_items(playlist_id: str, request: Request):
    """`POST /Playlists/{id}/Items` —— 给场景挂上播放列表标签。"""
    tag_id = _strip_playlist_prefix(playlist_id)
    parent_id = await _parent_tag_id(request)
    if not tag_id or not await _is_playlist_tag(tag_id, parent_id):
        return JSONResponse({"error": "Not a playlist"}, status_code=404)

    scene_ids = await _request_scene_ids(request, "Ids", "ids")
    try:
        added = 0
        for sid in scene_ids:
            if await _attach_tag(sid, tag_id):
                added += 1
        log.info("向 playlist-%s 加入 %d 个场景", tag_id, added)
        return JSONResponse({})
    except Exception as exc:  # noqa: BLE001
        log.error("POST /Playlists/%s/Items 失败: %s", playlist_id, exc)
        return JSONResponse({"error": str(exc)}, status_code=500)


@router.delete("/Playlists/{playlist_id}/Items")
@router.delete("/Playlists/{playlist_id}/Items/")
async def endpoint_playlist_remove_items(playlist_id: str, request: Request):
    """`DELETE /Playlists/{id}/Items` —— 从场景上摘掉播放列表标签。

    Jellyfin 用 entryIds（列表行 id），但真实客户端（Infuse/web）常直接发底层
    场景 id；两者等价处理。
    """
    tag_id = _strip_playlist_prefix(playlist_id)
    parent_id = await _parent_tag_id(request)
    if not tag_id or not await _is_playlist_tag(tag_id, parent_id):
        return JSONResponse({"error": "Not a playlist"}, status_code=404)

    scene_ids = await _request_scene_ids(request, "EntryIds", "entryIds", "Ids", "ids")
    try:
        removed = 0
        for sid in scene_ids:
            if await _detach_tag(sid, tag_id):
                removed += 1
        log.info("从 playlist-%s 移除 %d 个场景", tag_id, removed)
        return JSONResponse({})
    except Exception as exc:  # noqa: BLE001
        log.error("DELETE /Playlists/%s/Items 失败: %s", playlist_id, exc)
        return JSONResponse({"error": str(exc)}, status_code=500)


@router.post("/Playlists/{playlist_id}/Items/{item_id}/Move/{new_index}")
async def endpoint_playlist_move_item(playlist_id: str, item_id: str, new_index: str, request: Request):
    """`POST /Playlists/{id}/Items/{itemId}/Move/{n}` —— 重排。

    标签对场景没有顺序，接受请求回 204；下次 /Items 仍按 updated_at 排序。
    """
    tag_id = _strip_playlist_prefix(playlist_id)
    parent_id = await _parent_tag_id(request)
    if not tag_id or not await _is_playlist_tag(tag_id, parent_id):
        return JSONResponse({"error": "Not a playlist"}, status_code=404)
    log.debug("忽略 playlist-%s 的重排请求（标签无序）", tag_id)
    return Response(status_code=204)


# ------------------------------------------------------------------ /Playlists/{id}/Users

def _stub_user_record() -> Dict[str, Any]:
    """单用户代理唯一认的用户（PlaylistUserPermissions 形状）。"""
    user = build_user_dto()
    return {"UserId": user.get("Id"), "UserName": user.get("Name"), "CanEdit": True}


@router.get("/Playlists/{playlist_id}/Users")
async def endpoint_playlist_users(playlist_id: str, request: Request):
    """`GET /Playlists/{id}/Users` —— 有权限的用户列表（恒为当前用户）。"""
    tag_id = _strip_playlist_prefix(playlist_id)
    parent_id = await _parent_tag_id(request)
    if not tag_id or not await _is_playlist_tag(tag_id, parent_id):
        return JSONResponse({"error": "Not a playlist"}, status_code=404)
    return JSONResponse([_stub_user_record()])


@router.get("/Playlists/{playlist_id}/Users/{user_id}")
async def endpoint_playlist_user(playlist_id: str, user_id: str, request: Request):
    """`GET /Playlists/{id}/Users/{userId}` —— 单用户查询。"""
    tag_id = _strip_playlist_prefix(playlist_id)
    parent_id = await _parent_tag_id(request)
    if not tag_id or not await _is_playlist_tag(tag_id, parent_id):
        return JSONResponse({"error": "Not a playlist"}, status_code=404)
    return JSONResponse(_stub_user_record())


@router.post("/Playlists/{playlist_id}/Users/{user_id}")
async def endpoint_playlist_user_update(playlist_id: str, user_id: str, request: Request):
    """`POST /Playlists/{id}/Users/{userId}` —— 收下不回写（无权限模型）。"""
    tag_id = _strip_playlist_prefix(playlist_id)
    parent_id = await _parent_tag_id(request)
    if not tag_id or not await _is_playlist_tag(tag_id, parent_id):
        return JSONResponse({"error": "Not a playlist"}, status_code=404)
    return Response(status_code=204)


@router.delete("/Playlists/{playlist_id}/Users/{user_id}")
async def endpoint_playlist_user_remove(playlist_id: str, user_id: str, request: Request):
    """`DELETE /Playlists/{id}/Users/{userId}` —— 收下不回写。"""
    tag_id = _strip_playlist_prefix(playlist_id)
    parent_id = await _parent_tag_id(request)
    if not tag_id or not await _is_playlist_tag(tag_id, parent_id):
        return JSONResponse({"error": "Not a playlist"}, status_code=404)
    return Response(status_code=204)
