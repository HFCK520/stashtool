"""公共模式：按标签屏蔽影片 + 隐藏无图条目（sjp `public_mode.py` 的 `ban_tags`
与 `hide_no_image` 两部分）。

三层防护，缺任何一层都会漏：

1. **查询层**：`StashClient.query()` 给每个 `findScenes` 塞
   `AND: {tags: {value: [标签 id], modifier: EXCLUDES}, NOT: {is_missing: "cover"}}`。
   只做响应过滤的话，「先取 N 条再过滤」会让首页「最新」整行被掏空，
   分页与 `TotalRecordCount` 也一起错。无封面影片同样只能在这一层排除
   （场景 DTO 的 ImageTags 恒为 `{Primary: "img"}`，响应层看不出有没有封面）。
2. **路径层**：路径/查询串里出现被屏蔽的 `scene-<id>` 一律 404。
   详情走 `findScene(id:)`（单数），图片与视频流根本不查 GraphQL，只能在这层拦。
3. **响应层**：JSON 响应里的条目按 Id 过滤；无头像的 `performer-<id>`
   （条目没有 `ImageTags`）在 `PUBLIC_HIDE_NO_IMAGE` 打开时一并丢弃。
   `findScenes(ids: …)` 会**忽略** `scene_filter`（v0.32 实测），播放列表、
   合集解析这类按 id 取片的路径靠这一层兜。

编辑入口在「Emby 网关 → 公共模式」，存 `PUBLIC_BAN_TAGS`（Stash 标签名）与
`PUBLIC_HIDE_NO_IMAGE`（默认开）。只在 `PUBLIC_MODE` 打开时生效；
标签名→id 与影片 id 集合缓存 15 分钟，改配置后下一个请求就会重算。
"""
from __future__ import annotations

import asyncio
import contextlib
import contextvars
import json
import logging
import re
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

log = logging.getLogger("stashtool.emby")

REFRESH_SECONDS = 15 * 60
_MAX_JSON_BYTES = 8 * 1024 * 1024

_SCENE_ID_RE = re.compile(r"scene-(\d+)")

# 只有置位了的请求（Emby 协议面）才做排除；管理界面要看真实数据。
_PUBLIC_CTX: contextvars.ContextVar = contextvars.ContextVar(
    "stashtool_public_request", default=False)


def is_public_request() -> bool:
    return bool(_PUBLIC_CTX.get())


@contextlib.contextmanager
def public_bypass():
    """临时关掉公共模式改写（聚合扫描这类「全库口径」的查询要用）。"""
    token = _PUBLIC_CTX.set(False)
    try:
        yield
    finally:
        _PUBLIC_CTX.reset(token)


# ---------------------------------------------------------------- state

@dataclass
class _Ban:
    key: tuple = ()          # (标签名元组, Stash GraphQL 地址, 隐藏无图)
    tag_ids: Tuple[str, ...] = ()
    scene_ids: frozenset = frozenset()
    tags: Tuple[Tuple[str, str, int], ...] = ()   # (名字, id, 影片数)
    missing: Tuple[str, ...] = ()
    hide_no_image: bool = False
    at: float = 0.0


_state = _Ban()
_lock: Optional[asyncio.Lock] = None
_lock_loop: Optional[int] = None


def _lock_obj() -> asyncio.Lock:
    """锁要绑在当前事件循环上：dev 热重载、测试与容器里都会换 loop。"""
    global _lock, _lock_loop
    loop = asyncio.get_running_loop()
    if _lock is None or _lock_loop != id(loop):
        _lock = asyncio.Lock()
        _lock_loop = id(loop)
    return _lock


def _reset() -> None:
    global _state
    _state = _Ban()


def ban_names(settings, active_only: bool = True) -> Tuple[str, ...]:
    """屏蔽标签名清单。`active_only=True`（默认）时公共模式关着就是空。"""
    if settings is None:
        return ()
    if active_only and not settings.get("PUBLIC_MODE"):
        return ()
    raw = settings.get("PUBLIC_BAN_TAGS") or []
    if isinstance(raw, str):
        raw = raw.split(",")
    out: List[str] = []
    for name in raw:
        value = str(name).strip()
        if value and value not in out:
            out.append(value)
    return tuple(out)


def hide_no_image(settings, active_only: bool = True) -> bool:
    """是否隐藏没有封面的场景 / 没有头像的演员（`PUBLIC_HIDE_NO_IMAGE`，默认开）。"""
    if settings is None:
        return False
    if active_only and not settings.get("PUBLIC_MODE"):
        return False
    return settings.get("PUBLIC_HIDE_NO_IMAGE") is not False


def public_active(settings) -> bool:
    """公共模式是否有任何内容过滤要做（标签屏蔽或无图隐藏）——关着就直通。"""
    return bool(ban_names(settings)) or hide_no_image(settings)


def excluded_tag_ids() -> List[str]:
    return list(_state.tag_ids)


def banned_scene_ids() -> frozenset:
    return _state.scene_ids


def snapshot() -> Dict[str, Any]:
    return {
        "tags": [{"name": n, "id": i, "scene_count": c} for (n, i, c) in _state.tags],
        "missing": list(_state.missing),
        "scene_count": len(_state.scene_ids),
        "hide_no_image": _state.hide_no_image,
        "resolved_at": _state.at,
    }


def _stale(key) -> bool:
    return _state.key != key or _state.at <= 0 or (time.time() - _state.at) > REFRESH_SECONDS


# ---------------------------------------------------------------- fetch

_TAG_QUERY = (
    "query($n: String!) { findTags(tag_filter: {name: {value: $n, modifier: EQUALS}},"
    " filter: {per_page: -1}) { tags { id name scene_count } } }"
)
_SCENE_QUERY = (
    "query($t: [ID!]) { findScenes("
    " scene_filter: {tags: {value: $t, modifier: INCLUDES}},"   # INCLUDES = 任一命中
    " filter: {per_page: -1}) { scenes { id } } }"
)


async def _fetch(stash, names: Tuple[str, ...]) -> Tuple[tuple, frozenset, tuple]:
    token = _PUBLIC_CTX.set(False)   # 刷新自身不能带排除条件，否则会把自己越算越小
    try:
        tags: List[Tuple[str, str, int]] = []
        missing: List[str] = []
        ids: List[str] = []
        for name in names:
            data = await stash.query(_TAG_QUERY, {"n": name})
            found = [
                t for t in ((data.get("findTags") or {}).get("tags") or [])
                if (t.get("name") or "").strip().casefold() == name.casefold() and t.get("id")
            ]
            if not found:
                missing.append(name)
                continue
            tag = found[0]
            tags.append((str(tag["name"]), str(tag["id"]), int(tag.get("scene_count") or 0)))
            ids.append(str(tag["id"]))
        scene_ids = frozenset()
        if ids:
            data = await stash.query(_SCENE_QUERY, {"t": ids})
            scene_ids = frozenset(
                str(s.get("id"))
                for s in ((data.get("findScenes") or {}).get("scenes") or [])
                if s.get("id")
            )
        return tuple(tags), scene_ids, tuple(missing)
    finally:
        _PUBLIC_CTX.reset(token)


async def ensure(settings, stash, force: bool = False,
                 names: Optional[Tuple[str, ...]] = None) -> None:
    """确保屏蔽清单与配置一致（过期/换标签名/换开关时重算；失败沿用上一份缓存）。

    `names` 给管理界面用：公共模式关着也能预先算好「这些标签会屏蔽多少部」。
    只开「隐藏无图」而没有任何屏蔽标签时不用查标签，但仍要记下这个开关，
    供 `prepare_query` 注入 `NOT: {is_missing: "cover"}`。
    """
    global _state
    if names is None:
        names = ban_names(settings)
    hide = hide_no_image(settings)
    if not names and not hide:
        _reset()
        return
    key = (tuple(names), str(getattr(stash, "graphql_url", "") or ""), hide)
    if not force and not _stale(key):
        return
    async with _lock_obj():
        if not force and not _stale(key):
            return
        try:
            if names:
                tags, scene_ids, missing = await _fetch(stash, names)
            else:
                tags, scene_ids, missing = (), frozenset(), ()
        except Exception as exc:  # noqa: BLE001 —— 连不上 Stash 不该让请求 500
            log.warning("公共模式标签屏蔽：刷新失败（%d 部影片沿用上一份缓存）：%s",
                        len(_state.scene_ids), exc)
            if _state.key != key:
                # 换了标签清单却没拿到新 id：宁可先不屏蔽，也不能拿旧标签冒充
                _state.tag_ids = ()
                _state.scene_ids = frozenset()
                _state.tags = ()
                _state.missing = names
            _state.key = key
            _state.hide_no_image = hide
            _state.at = time.time() - REFRESH_SECONDS + 60   # 60 秒后再试
            return
        _state = _Ban(key=key, tag_ids=tuple(t[1] for t in tags), scene_ids=scene_ids,
                      tags=tags, missing=missing, hide_no_image=hide, at=time.time())
        log.info("公共模式标签屏蔽：%d 个标签 → %d 部影片%s%s",
                 len(tags), len(scene_ids),
                 "；无封面影片/无头像演员一并隐藏" if hide else "",
                 ("；未找到：" + "、".join(missing)) if missing else "")


def _reset_missing_after_failure(exc: Exception) -> None:
    """失败时把 missing 写进日志一次，管理页也能看到缺哪个标签。"""
    log.debug("公共模式标签屏蔽刷新失败：%s", exc)


# ---------------------------------------------------------------- query rewrite
# 语法要点（Stash v0.32 实测）：
#   scene_filter: {tags: {value: […], modifier: INCLUDES},
#                  AND: {tags: {value: […], modifier: EXCLUDES}}}
#   —— AND 是单个 SceneFilterType（不是数组）；EXCLUDES 放进 AND 才不会和
#   父级 tags INCLUDES 打架。NOT + 同层 tags 会直接返回 0 条，别用。
#   注意 `findScenes(ids: …)` 会忽略 scene_filter（走响应层过滤）。

def _match_brace(text: str, start: int) -> int:
    depth = 0
    quote = None
    i = start
    while i < len(text):
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def _match_paren(text: str, start: int) -> int:
    depth = 0
    quote = None
    i = start
    while i < len(text):
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def _tags_excl(tag_ids) -> Dict[str, Any]:
    return {"value": list(tag_ids), "modifier": "EXCLUDES"}


def _and_clause(tag_ids, hide_no_image: bool = False) -> Optional[str]:
    """`AND: {...}` 子句；标签排除与「无封面」排除可以同时出现。"""
    parts: List[str] = []
    if tag_ids:
        parts.append("tags: {value: [%s], modifier: EXCLUDES}" % ", ".join(
            '"%s"' % t for t in tag_ids))
    if hide_no_image:
        parts.append('NOT: {is_missing: "cover"}')
    if not parts:
        return None
    return "AND: {%s}" % ", ".join(parts)


def _inject_into_filter(obj: Optional[dict], tag_ids,
                        hide_no_image: bool = False) -> Optional[dict]:
    """在 SceneFilterType 里加排除；已有 AND 时合并进去（认不出就放弃）。"""
    if obj is None:
        obj = {}
    if not isinstance(obj, dict):
        return None
    if "NOT" in obj:
        # v0.32 实测：同一层不能同时有 AND 与 NOT（`cannot have AND and NOT in
        # the same filter`），查询会整个报错、端点静默回空。交给响应层过滤。
        return None
    inner: Dict[str, Any] = {}
    if tag_ids:
        inner["tags"] = _tags_excl(tag_ids)
    if hide_no_image:
        inner["NOT"] = {"is_missing": "cover"}
    if not inner:
        return None
    existing = obj.get("AND")
    out = dict(obj)
    if existing is None:
        out["AND"] = inner
        return out
    if isinstance(existing, dict):
        # 同键同值（例如两边都要 NOT is_missing cover）可以并；值不同才放弃
        if not any(k in existing and existing[k] != v for k, v in inner.items()):
            out["AND"] = {**existing, **inner}
            return out
    return None   # 已有别的 AND.tags / AND.NOT：放弃注入，响应层过滤兜底


def _rewrite_call(args: str, variables: dict, tag_ids,
                  hide_no_image: bool = False) -> Optional[str]:
    """改写一个 findScenes(...) 的实参表。"""
    m = re.search(r"\bscene_filter\s*:", args)
    if m:
        pos = m.end()
        while pos < len(args) and args[pos].isspace():
            pos += 1
        if pos < len(args) and args[pos] == "$":
            vm = re.match(r"\$(\w+)", args[pos:])
            if not vm:
                return None
            name = vm.group(1)
            new_val = _inject_into_filter(variables.get(name), tag_ids, hide_no_image)
            if new_val is None:
                return None
            variables[name] = new_val
            return args
        if pos < len(args) and args[pos] == "{":
            end = _match_brace(args, pos)
            if end < 0:
                return None
            inner = args[pos + 1:end]
            if "AND" in inner or "NOT" in inner:
                return None   # 内联对象里已有 AND/NOT：不冒险拼字符串（同层混用会报错）
            body = inner.strip()
            joiner = ", " if body and not body.endswith(",") else " "
            clause = _and_clause(tag_ids, hide_no_image)
            if clause is None:
                return None
            return args[:pos + 1] + body + joiner + clause + args[end:]
        return None
    clause = _and_clause(tag_ids, hide_no_image)
    if clause is None:
        return None
    body = args.strip()
    call_clause = "scene_filter: {%s}" % clause
    if not body:
        return call_clause
    if body.endswith(","):
        return call_clause + " " + body
    return call_clause + ", " + body


def _rewrite_performer_call(args: str, variables: dict) -> Optional[str]:
    """给一个 findPerformers(...) 的实参表补 `NOT: {is_missing: "image"}`。

    Stash 对没有头像的演员会给一个 `default=true` 占位图（`image_path` 永远非空），
    所以不能像 sjp 那样靠条目上有没有 ImageTags 判断；直接走 Stash 的
    `performer_filter.is_missing` 才真的把这类演员排除掉，计数与翻页也才对。
    """
    clause = 'performer_filter: {NOT: {is_missing: "image"}}'
    m = re.search(r"\bperformer_filter\s*:\s*", args)
    if m:
        pos = m.end()
        if pos < len(args) and args[pos] == "$":
            vm = re.match(r"\$(\w+)", args[pos:])
            if not vm:
                return None
            name = vm.group(1)
            new_val = _inject_into_performer_filter(variables.get(name))
            if new_val is None:
                return None
            variables[name] = new_val
            return args
        if pos < len(args) and args[pos] == "{":
            end = _match_brace(args, pos)
            if end < 0:
                return None
            inner = args[pos + 1:end]
            if "NOT" in inner:
                return None
            body = inner.strip()
            joiner = ", " if body and not body.endswith(",") else " "
            return (args[:pos + 1] + body + joiner + 'NOT: {is_missing: "image"}'
                    + args[end:])
        return None
    body = args.strip()
    if not body:
        return clause
    if body.endswith(","):
        return clause + " " + body
    return clause + ", " + body


def _inject_into_performer_filter(obj: Optional[dict]) -> Optional[dict]:
    if obj is None:
        obj = {}
    if not isinstance(obj, dict):
        return None
    if "NOT" in obj:
        return obj if obj.get("NOT") == {"is_missing": "image"} else None
    out = dict(obj)
    out["NOT"] = {"is_missing": "image"}
    return out


def prepare_query(query: str, variables: Optional[dict] = None,
                  tag_ids: Optional[List[str]] = None,
                  hide_no_image: Optional[bool] = None):
    """给文档里每个 findScenes / findPerformers 调用补上排除条件。"""
    if not query or ("findScenes" not in query and "findPerformers" not in query):
        return query, variables
    ids = list(_state.tag_ids if tag_ids is None else tag_ids)
    hide = bool(_state.hide_no_image if hide_no_image is None else hide_no_image)
    if not ids and not hide:
        return query, variables
    if variables is None:
        variables = {}
    elif not isinstance(variables, dict):
        return query, variables
    else:
        variables = dict(variables)
    try:
        out = query
        # 从后往前改，避免前面的插入把后面的偏移量顶掉
        for pos in reversed([m.end() for m in re.finditer(r"\bfindScenes\b", out)]):
            i = pos
            while i < len(out) and out[i].isspace():
                i += 1
            if i < len(out) and out[i] == "(":
                end = _match_paren(out, i)
                if end < 0:
                    continue
                new_args = _rewrite_call(out[i + 1:end], variables, ids, hide)
                if new_args is None:
                    continue
                out = out[:i + 1] + new_args + out[end:]
            elif i < len(out) and out[i] == "{":
                # findScenes { count } —— 无参调用，补一个 scene_filter
                clause = _and_clause(ids, hide)
                if clause is None:
                    continue
                out = out[:pos] + "(scene_filter: {%s}) " % clause + out[pos:]
        if hide:
            for pos in reversed([m.end() for m in re.finditer(r"\bfindPerformers\b", out)]):
                i = pos
                while i < len(out) and out[i].isspace():
                    i += 1
                if i < len(out) and out[i] == "(":
                    end = _match_paren(out, i)
                    if end < 0:
                        continue
                    new_args = _rewrite_performer_call(out[i + 1:end], variables)
                    if new_args is None:
                        continue
                    out = out[:i + 1] + new_args + out[end:]
                elif i < len(out) and out[i] == "{":
                    out = out[:pos] + '(performer_filter: {NOT: {is_missing: "image"}}) ' + out[pos:]
        return out, variables
    except Exception as exc:  # noqa: BLE001 —— 改写失败退回响应层过滤
        log.warning("公共模式：findScenes 改写出错（%s），改用响应层过滤", exc)
        return query, variables


# ---------------------------------------------------------------- response filter

def _hit(text: str) -> bool:
    if not _state.scene_ids or not text:
        return False
    for m in _SCENE_ID_RE.finditer(text):
        if m.group(1) in _state.scene_ids:
            return True
    return False


def _split(items: List[Any]) -> Tuple[List[Any], int]:
    kept: List[Any] = []
    dropped = 0
    hide = _state.hide_no_image
    for it in items:
        if isinstance(it, dict):
            iid = str(it.get("Id") or it.get("ItemId") or "")
            if _hit(iid):
                dropped += 1
                continue
            # 演员没头像：映射层那时就不给 ImageTags（`mapping/performer.py`），
            # 列表里看不出「有没有图」的只有演员这一类，场景靠查询层排。
            if hide and iid.startswith("performer-") and not it.get("ImageTags"):
                dropped += 1
                continue
        kept.append(it)
    return kept, dropped


def _transform(body: bytes) -> bytes:
    try:
        data = json.loads(body)
    except Exception:  # noqa: BLE001
        return body
    changed = False
    if isinstance(data, list):
        if any(isinstance(x, dict) for x in data):
            kept, dropped = _split(data)
            if dropped:
                data = kept
                changed = True
    elif isinstance(data, dict) and isinstance(data.get("Items"), list):
        items = data["Items"]
        kept, dropped = _split(items)
        if dropped:
            data["Items"] = kept
            total = data.get("TotalRecordCount")
            # 只有「总数就是这一页」时才跟着减，别去改整库总数
            if isinstance(total, int) and total <= len(items):
                data["TotalRecordCount"] = max(0, total - dropped)
            changed = True
    if not changed:
        return body
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()


# ---------------------------------------------------------------- middleware

async def _deny(send) -> None:
    body = b'{"error":"not found"}'
    await send({
        "type": "http.response.start",
        "status": 404,
        "headers": [(b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode())],
    })
    await send({"type": "http.response.body", "body": body})


class PublicBanMiddleware:
    """公共模式屏蔽：被屏蔽的影片在任何入口都 404，JSON 列表里也不出现。"""

    def __init__(self, app, settings=None, stash=None):
        self.app = app
        self.settings = settings
        self.stash = stash

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http" or self.settings is None or self.stash is None:
            return await self.app(scope, receive, send)
        if not public_active(self.settings):
            return await self.app(scope, receive, send)
        path = scope.get("path") or ""
        # 管理界面/健康检查要看真实数据（单端口模式下同一个 app）
        if path.startswith(("/admin", "/health")):
            return await self.app(scope, receive, send)

        try:
            await ensure(self.settings, self.stash)
        except Exception as exc:  # noqa: BLE001
            log.warning("公共模式标签屏蔽：ensure 失败 %s", exc)

        if _hit(path) or _hit((scope.get("query_string") or b"").decode("latin-1")):
            log.info("公共模式：拒绝 %s %s", scope.get("method"), path)
            return await _deny(send)

        state: Dict[str, Any] = {"json": False, "status": 200, "headers": [], "chunks": [], "size": 0}

        async def send_wrapper(message):
            mtype = message["type"]
            if mtype == "http.response.start":
                headers = message.get("headers") or []
                ctype = b""
                for k, v in headers:
                    if k.lower() == b"content-type":
                        ctype = v.lower()
                state["status"] = message.get("status", 200)
                state["headers"] = headers
                state["json"] = state["status"] == 200 and b"json" in ctype
                if not state["json"]:
                    await send(message)
                return
            if mtype == "http.response.body":
                if not state["json"]:
                    await send(message)
                    return
                chunk = message.get("body", b"") or b""
                state["chunks"].append(chunk)
                state["size"] += len(chunk)
                if message.get("more_body"):
                    return
                body = b"".join(state["chunks"])
                if state["size"] <= _MAX_JSON_BYTES:
                    try:
                        body = _transform(body)
                    except Exception as exc:  # noqa: BLE001
                        log.warning("公共模式：响应过滤失败 %s", exc)
                headers = [(k, v) for (k, v) in state["headers"]
                           if k.lower() != b"content-length"]
                headers.append((b"content-length", str(len(body)).encode()))
                await send({"type": "http.response.start", "status": state["status"],
                            "headers": headers})
                await send({"type": "http.response.body", "body": body})
                return
            await send(message)

        token = _PUBLIC_CTX.set(True)
        try:
            return await self.app(scope, receive, send_wrapper)
        finally:
            _PUBLIC_CTX.reset(token)
