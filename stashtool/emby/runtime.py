"""运行时配置桥接层。

移植自 sjp 的映射/端点模块原本 `from stash_jellyfin_proxy import runtime`，
只读模块级属性。这里用模块级 `__getattr__` 把这些属性接到 stashtool 的
`Settings` 上：

- 键名与 stashtool settings 相同的直接读 settings（环境变量 > config.json > 默认值）；
- stashtool 还没有的键用 `_DEFAULTS`（值与 sjp 的 runtime.py 一致）；
- 可变容器（缓存等）放在 `_STATE`，保证同一进程内是同一个对象。

**不要** `from ..runtime import SERVER_ID` —— 那样拿到的是 import 时的快照。
一律 `from .. import runtime` 然后 `runtime.SERVER_ID`。
"""
from __future__ import annotations

import logging
from typing import Any, Dict, Optional

log = logging.getLogger("stashtool.emby.runtime")

_settings: Any = None

# stashtool 还没有对应 Field 的键：默认值与 sjp 的 runtime.py 保持一致
_DEFAULTS: Dict[str, Any] = {
    "STASH_URL": "",
    "STASH_API_KEY": "",
    "STASH_GRAPHQL_PATH": "/graphql",
    "STASH_VERIFY_TLS": False,
    "STASH_TIMEOUT": 30,
    "STASH_RETRIES": 3,
    "SERVER_ID": "",
    "SERVER_NAME": "Stash 媒体服务器",
    "SJS_USER": "",
    "SJS_PASSWORD": "",
    "ACCESS_TOKEN": "",
    "FAVORITE_TAG": "",
    "LATEST_GROUPS": [],
    "BANNER_MODE": "recent",
    "BANNER_POOL_SIZE": 200,
    "BANNER_TAGS": [],
    "ENABLE_FILTERS": True,
    "ENABLE_IMAGE_RESIZE": True,
    "ENABLE_TAG_FILTERS": False,
    "ENABLE_ALL_TAGS": False,
    "DEFAULT_PAGE_SIZE": 50,
    "MAX_PAGE_SIZE": 200,
    "IMAGE_CACHE_MAX_SIZE": 100,
    "SERIES_TAG": "Series",
    "SERIES_EPISODE_PATTERNS": "",
    "PLAYLIST_PARENT_TAG": "Playlists",
    "POSTER_CROP_ANCHOR": "center",
    "POSTER_CROP_TAGS": [],
    "BACKDROP_WEBP_FIRST": False,
    "GENRE_MODE": "parent_tag",
    "GENRE_PARENT_TAG": "GENRE",
    "GENRE_TOP_N": 25,
    "SORT_STRIP_ARTICLES": ["The", "A", "An"],
    "OFFICIAL_RATING": "NC-17",
    "FILTER_TAGS_MAX": 50,
    "GENRE_FILTER_LOGIC": "AND",
    "FILTER_TAGS_WALK_HIERARCHY": True,
    "SEARCH_INCLUDE_SCENES": True,
    "SEARCH_INCLUDE_PERFORMERS": True,
    "SEARCH_INCLUDE_STUDIOS": True,
    "SEARCH_INCLUDE_GROUPS": True,
    "HERO_SOURCE": "recent",
    "HERO_MIN_RATING": 75,
    "SCENES_DEFAULT_SORT": "DateCreated",
    "STUDIOS_DEFAULT_SORT": "SortName",
    "PERFORMERS_DEFAULT_SORT": "SortName",
    "GROUPS_DEFAULT_SORT": "SortName",
    "SAVED_FILTERS_DEFAULT_SORT": "PlayCount",
    "EMBY_LATEST_IMAGE_PORTRAIT": False,
    "IMAGE_CACHE_TTL_HOURS": 24,
}

# 进程内共享的可变状态（sjp 里是模块级变量）
_STATE: Dict[str, Any] = {
    "IMAGE_CACHE": {},
    "SERIES_SCENE_CACHE": {},
    "MIGRATION_LOG": [],
    "CUSTOM_LIBRARIES": [],
}


def bind(settings) -> None:
    """进程启动时注入 Settings（app.create_app 里调用）。"""
    global _settings
    _settings = settings


def __getattr__(name: str) -> Any:
    if name.startswith("_"):
        raise AttributeError(name)
    if name in _STATE:
        return _STATE[name]
    if _settings is not None:
        value = _settings.get(name)
        if value is not None and value != "":
            return value
    if name in _DEFAULTS:
        default = _DEFAULTS[name]
        # 可变默认值必须共享同一个对象
        if isinstance(default, (list, dict, set)):
            return _STATE.setdefault(name, default)
        return default
    raise AttributeError(f"sjp runtime 没有这个配置项：{name}")


async def stash_query(query: str, variables: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """sjp 的 GraphQL 调用约定：返回 `{"data": {...}}`。

    走 stashtool 的 StashClient（失败抛 StashError，不静默吞错），
    只在最外层补上 sjp 期望的 `data` 包装。
    """
    from ..stash import client as stash_module

    client = stash_module.stash_client
    if client is None:
        raise RuntimeError("StashClient 尚未绑定（app.create_app 里 bind() 之前就调用了）")
    data = await client.query(query, variables or {})
    return {"data": data}
