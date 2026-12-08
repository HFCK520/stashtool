"""Stash 标签查询 / 按名创建（移植自 sjp `stash/tags.py`，逻辑零改写）。

收藏（FAVORITE_TAG）、播放列表（PLAYLIST_PARENT_TAG 子标签）都靠它：
命中已存在标签时**大小写不敏感**复用，避免 Series/SERIES 这种重复建标签。
"""
from __future__ import annotations

import logging

from ..emby.runtime import stash_query

log = logging.getLogger("stashtool.stash.tags")

# 热路径缓存：小写名 → tag id（不设 TTL，标签 id 不会变）
_tag_id_cache: dict = {}


async def get_or_create_tag(tag_name: str):
    """返回 `tag_name` 的 Stash 标签 id；不存在则按调用方大小写创建。"""
    if not tag_name:
        return None
    cache_key = tag_name.lower()
    if cache_key in _tag_id_cache:
        return _tag_id_cache[cache_key]
    try:
        q = ("query FindTags($q: String!) { findTags(filter: {q: $q, per_page: 50}) "
             "{ tags { id name } } }")
        res = await stash_query(q, {"q": tag_name})
        tags = (res.get("data") or {}).get("findTags", {}).get("tags", [])
        for t in tags:
            if (t.get("name") or "").lower() == cache_key:
                _tag_id_cache[cache_key] = t["id"]
                return t["id"]
        create_q = ("mutation TagCreate($input: TagCreateInput!) { tagCreate(input: $input) "
                    "{ id name } }")
        res = await stash_query(create_q, {"input": {"name": tag_name}})
        tag = (res.get("data") or {}).get("tagCreate")
        if tag:
            _tag_id_cache[cache_key] = tag["id"]
            log.info("创建标签 %s (id=%s)", tag_name, tag["id"])
            return tag["id"]
    except Exception as exc:  # noqa: BLE001 —— 标签失败不该让端点 500
        log.error("取/建标签 %s 失败: %s", tag_name, exc)
    return None


def invalidate(tag_name: str) -> None:
    """删掉缓存（标签被重命名/删除后调用）。"""
    if tag_name:
        _tag_id_cache.pop(tag_name.lower(), None)
