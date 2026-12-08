"""请求路径改写：`/emby` 前缀剥离 + 大小写不敏感匹配。

顺序与 sjp 一致且必须一致：CORS → 日志 → **前缀** → 大小写 → 认证。
前缀必须在大写写规范化之前剥：`/emby/items/...` 若先被规范化成小写端点名，
就再也不匹配任何路由 → 客户端空库且**没有任何报错**。
"""
from __future__ import annotations

import logging
import re
from typing import Dict, List, Tuple

from starlette.types import ASGIApp, Receive, Scope, Send

log = logging.getLogger("stashtool.emby")

PREFIXES = ("/embywebsocket", "/emby")


def _strip_prefix(path: str) -> str:
    for prefix in PREFIXES:
        if path == prefix:
            return "/"
        if path.startswith(prefix + "/"):
            return path[len(prefix):]
    return path


class EmbyPathMiddleware:
    """剥前缀 + 按路由模板做大小写规范化。"""

    def __init__(self, app: ASGIApp, routes=None):
        self.app = app
        self._routes: List[Tuple[re.Pattern, List[str]]] = []
        if routes is not None:
            self.build(routes)

    @staticmethod
    def _templates(routes) -> List[str]:
        """把路由对象的模板摊平。

        FastAPI 0.165 起 `include_router` 会在父 router 里放一层
        `_IncludedRouter` 包装对象（没有 `.path`，真路由在 `.original_router.routes`），
        直接 `getattr(route, "path")` 会拿到 None —— 表现为"子路由的小写路径全部落
        兜底、大写正常"。0.133 及更早是直接摊平的，所以这里两种都要吃得下。
        """
        out: List[str] = []

        def walk(items, depth: int = 0) -> None:
            if depth > 6:
                return
            for route in items or []:
                template = getattr(route, "path", None)
                if template:
                    out.append(template)
                    continue
                inner = getattr(route, "original_router", None)
                if inner is not None:
                    walk(getattr(inner, "routes", []), depth + 1)
                    continue
                walk(getattr(route, "routes", []), depth + 1)

        walk(routes)
        return out

    def build(self, routes) -> None:
        """路由注册完必须调用一次，否则新路由只认精确大小写。"""
        compiled: List[Tuple[re.Pattern, List[str]]] = []
        for template in self._templates(routes):
            segments = template.strip("/").split("/")
            pattern = "/" + "/".join(
                "[^/]+" if seg.startswith("{") else re.escape(seg.lower())
                for seg in segments
            )
            compiled.append((re.compile("^" + pattern + "$"), segments))
        self._routes = compiled

    def _normalise(self, path: str) -> str:
        """按路由模板还原正确大小写。

        先匹配「全静态段」的模板，再退回带参数段的模板 —— 否则
        `/Users/authenticatebyname` 会先命中 `/Users/{user_id}`（第二段是参数，
        重建后原样返回），Emby 网页端的登录请求就被判成私有路径 401。
        """
        lowered = path.lower()
        actual = path.strip("/").split("/")

        def rebuild(segments) -> str:
            rebuilt = [
                actual[i] if segments[i].startswith("{") else segments[i]
                for i in range(len(segments))
            ]
            return "/" + "/".join(rebuilt)

        for require_static in (True, False):
            for pattern, segments in self._routes:
                if len(segments) != len(actual):
                    continue
                if require_static and any(s.startswith("{") for s in segments):
                    continue
                if pattern.match(lowered):
                    return rebuild(segments)
        return path

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in {"http", "websocket"}:
            original = scope.get("path", "/")
            path = _strip_prefix(original)
            normalised = self._normalise(path)
            if normalised != original:
                scope = dict(scope)
                scope["path"] = normalised
                scope["raw_path"] = normalised.encode("utf-8")
        await self.app(scope, receive, send)
