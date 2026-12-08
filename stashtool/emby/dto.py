"""Stash 对象 → Emby BaseItemDto。

只做 Emby 形状。字段宁缺毋滥：客户端对 `Id` 形态、`ImageTags`、`UserData` 最敏感，
其余按需补（缺字段通常只是某块区域空白，不会崩）。
"""
from __future__ import annotations

import hashlib
from typing import Any, Dict, List, Optional

TICKS = 10_000_000  # 1s


def stable_guid(raw: str) -> str:
    return hashlib.md5(raw.encode("utf-8")).hexdigest()


def scene_id(scene: Dict[str, Any]) -> str:
    return f"scene-{scene['id']}"


def scene_dto(scene: Dict[str, Any], server_id: str, parent_id: str = "",
              played: Optional[bool] = None) -> Dict[str, Any]:
    sid = scene_id(scene)
    runtime_s = _runtime_seconds(scene)
    files = scene.get("files") or []
    dto: Dict[str, Any] = {
        "Id": sid,
        "Name": scene.get("title") or _file_name(files) or f"Scene {scene['id']}",
        "SortName": (scene.get("title") or "").lower(),
        "ServerId": server_id,
        "Type": "Movie",
        "MediaType": "Video",
        "IsFolder": False,
        "ParentId": parent_id,
        "ProductionYear": _year(scene.get("date")),
        "PremiereDate": scene.get("date"),
        "DateCreated": scene.get("created_at"),
        "RunTimeTicks": int(round(runtime_s * TICKS)) if runtime_s else 0,
        "ImageTags": {"Primary": sid},
        "BackdropImageTags": [sid],
        "Genres": [t["name"] for t in _tags(scene)][:24],
        "Tags": [t["name"] for t in _tags(scene)],
        "MediaSources": [{
            "Id": sid,
            "Name": _file_name(files) or sid,
            "Container": _container(files),
            "RunTimeTicks": int(round(runtime_s * TICKS)) if runtime_s else 0,
            "SupportsDirectPlay": True,
            "SupportsDirectStream": True,
            "SupportsTranscoding": False,
            "MediaStreams": _media_streams(scene, runtime_s),
        }],
        "MediaSourceCount": 1,
        "CanDownload": True,
        "PlayAccess": "Full",
        "LocationType": "FileSystem",
        "UserData": _user_data(scene, played),
    }
    rating = _rating10(scene.get("rating100"))
    if rating is not None:
        dto["CommunityRating"] = rating
    return dto


def folder_dto(item_id: str, name: str, server_id: str,
               collection_type: str = "", parent_id: str = "",
               image: bool = True) -> Dict[str, Any]:
    dto = {
        "Id": item_id,
        "Name": name,
        "ServerId": server_id,
        "Type": "CollectionFolder" if collection_type else "Folder",
        "IsFolder": True,
        "ParentId": parent_id,
        "ChildCount": 0,
        "RecursiveItemCount": 0,
        "DateCreated": "2020-01-01T00:00:00.0000000Z",
    }
    if collection_type:
        dto["CollectionType"] = collection_type
    if image:
        dto["ImageTags"] = {"Primary": item_id}
    return dto


def _tags(obj: Dict[str, Any]) -> List[Dict[str, Any]]:
    return ((obj.get("tags") or []) if isinstance(obj.get("tags"), list) else []) or []


def _file_name(files: List[Dict[str, Any]]) -> str:
    for f in files or []:
        path = f.get("path") or ""
        if path:
            return path.replace("\\", "/").rsplit("/", 1)[-1]
    return ""


def _container(files: List[Dict[str, Any]]) -> str:
    name = _file_name(files)
    return name.rsplit(".", 1)[-1].lower() if "." in name else ""


def _runtime_seconds(scene: Dict[str, Any]) -> float:
    for f in scene.get("files") or []:
        dur = f.get("duration")
        if dur:
            return float(dur)
    return 0.0


def _year(date: Optional[str]) -> Optional[int]:
    if date and len(date) >= 4 and date[:4].isdigit():
        return int(date[:4])
    return None


def _rating10(rating100: Optional[float]) -> Optional[float]:
    if rating100 is None:
        return None
    return round(float(rating100) / 10.0, 1)


def _media_streams(scene: Dict[str, Any], runtime_s: float) -> List[Dict[str, Any]]:
    """视频流必须给，客户端靠它算比例；音频流按文件里声明的补。"""
    streams: List[Dict[str, Any]] = [{
        "Type": "Video",
        "Index": 0,
        "Codec": "h264",
        "IsDefault": True,
        "Width": 1920,
        "Height": 1080,
        "BitRate": 8000000,
    }]
    file = (scene.get("files") or [{}])[0]
    height = file.get("height") or 1080
    width = file.get("width") or 1920
    streams[0]["Width"] = int(width)
    streams[0]["Height"] = int(height)
    if file.get("video_codec"):
        streams[0]["Codec"] = file["video_codec"]
    if file.get("audio_codec"):
        streams.append({
            "Type": "Audio",
            "Index": 1,
            "Codec": file["audio_codec"],
            "Channels": 2,
            "IsDefault": True,
            "Language": "und",
        })
    return streams


def _user_data(scene: Dict[str, Any], played: Optional[bool] = None) -> Dict[str, Any]:
    resume = scene.get("resume_time") or 0
    return {
        "PlaybackPositionTicks": int(round(float(resume) * TICKS)),
        "PlayCount": int(scene.get("play_count") or 0),
        "IsFavorite": bool(scene.get("favorite")),
        "Played": bool(played) if played is not None else False,
    }
