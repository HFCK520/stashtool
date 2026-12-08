"""按客户端档案决定条目类型 / 海报形态（等价 sjp `mapping/image_policy.py`）。

sjp 有一套 [player.*] 档案 + UA 匹配器；stashtool 把这份知识放在设置的
`EMBY_CLIENT_PROFILES`（`[{"match": "Yamby", "poster_format": "portrait",
"performer_type": "Person", "playlist_native": false}, ...]`）。
没命中档案时用 sjp 的 `[player.default]` 取值：Person + portrait。
"""
from __future__ import annotations

from typing import Any, Dict

DEFAULT_PROFILE: Dict[str, Any] = {
    "poster_format": "portrait",
    "performer_type": "Person",
    "playlist_native": False,
}


def resolve_from_request(request) -> Dict[str, Any]:
    """UA 子串 → 档案；找不到就返回默认档案。"""
    if request is None:
        return dict(DEFAULT_PROFILE)
    try:
        settings = request.app.state.settings
        profiles = settings.get("EMBY_CLIENT_PROFILES") or []
    except Exception:  # noqa: BLE001
        profiles = []
    ua = (request.headers.get("user-agent") or "")
    for profile in profiles:
        if not isinstance(profile, dict):
            continue
        match = str(profile.get("match") or "").strip()
        if match and match.lower() in ua.lower():
            merged = dict(DEFAULT_PROFILE)
            merged.update({k: v for k, v in profile.items() if v is not None})
            return merged
    return dict(DEFAULT_PROFILE)


def scene_poster_format(request) -> str:
    return str(resolve_from_request(request).get("poster_format") or "portrait")


def performer_item_type(request) -> str:
    return str(resolve_from_request(request).get("performer_type") or "Person")


def playlist_collection_type(request) -> str:
    """能原生渲染播放列表的客户端给 playlists，其余退 movies。"""
    return "playlists" if resolve_from_request(request).get("playlist_native") else "movies"


def playlist_item_type(request) -> str:
    return "Playlist" if resolve_from_request(request).get("playlist_native") else "BoxSet"
