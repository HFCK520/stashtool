"""Emby 层的 DTO 增强（取自 sjp `patches/emby_compat.py` 的纯函数部分）。

移植原则：键名与取值逐字对齐 sjp 的 Emby 变体，只去掉 Jellyfin 分支。
这里只放无副作用的构造/补全函数，端点逻辑仍留在 `router.py`。
"""
from __future__ import annotations

import hashlib
import os
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from . import runtime
from .mapping.user import build_user_dto

EMBY_AUTH_PROVIDER = "Emby.Server.Implementations.Library.DefaultAuthenticationProvider"

# 调试用免密账号（env `TEST_USER`，默认 "test"；置空即关闭）。
# 登录页会多出一张无密码的用户卡，点它直接进 —— 只用于本地调试。
TEST_USER = (os.getenv("TEST_USER") or "test").strip()


def test_user_id() -> str:
    """测试账号的稳定 UUID：SERVER_ID 命名空间 + 用户名（与主用户不同 Id）。"""
    base = (runtime.SERVER_ID or "").replace("-", "").ljust(32, "0")[:32]
    return str(uuid.uuid5(uuid.UUID(base), TEST_USER or "test"))


def is_test_login(username: str, password: str) -> bool:
    """用户名命中 TEST_USER 且密码为空 —— 只有这种组合免密。"""
    return bool(TEST_USER) and (username or "").strip().lower() == TEST_USER.lower() \
        and not (password or "").strip()


def test_user_dto() -> Dict[str, Any]:
    dto = user_dto(TEST_USER)
    dto["Id"] = test_user_id()
    dto["HasPassword"] = False
    dto["HasConfiguredPassword"] = False
    dto["EnableAutoLogin"] = True
    return dto


def server_id() -> str:
    """服务器 Id 必须和条目的 ServerId 完全一致（Emby 网页端按它查客户端）。"""
    return str(runtime.SERVER_ID or "")


def policy() -> Dict[str, Any]:
    """Emby 4.10 UserPolicy（47 个属性，取自真机 openapi.json）。"""
    return {
        "IsAdministrator": True,
        "IsHidden": False,
        "IsHiddenRemotely": False,
        "IsHiddenFromUnusedDevices": False,
        "IsDisabled": False,
        "LockedOutDate": 0,
        "MaxParentalRating": None,
        "AllowTagOrRating": True,
        "BlockedTags": [],
        "IsTagBlockingModeInclusive": False,
        "IncludeTags": [],
        "EnableUserPreferenceAccess": True,
        "AccessSchedules": [],
        "BlockUnratedItems": [],
        "EnableRemoteControlOfOtherUsers": False,
        "EnableSharedDeviceControl": True,
        "EnableRemoteAccess": True,
        "EnableLiveTvManagement": False,
        "EnableLiveTvAccess": False,
        "EnableMediaPlayback": True,
        "EnableAudioPlaybackTranscoding": True,
        "EnableVideoPlaybackTranscoding": True,
        "EnableTranscodingQuality": True,
        "AutoRemoteQuality": 0,
        "EnablePlaybackRemuxing": True,
        "EnableContentDeletion": False,
        "RestrictedFeatures": [],
        "EnableContentDeletionFromFolders": [],
        "EnableContentDownloading": True,
        "EnableSubtitleDownloading": False,
        "EnableSubtitleManagement": False,
        "EnableSyncTranscoding": True,
        "EnableMediaConversion": False,
        "EnabledChannels": [],
        "EnableAllChannels": True,
        "EnabledFolders": [],
        "EnableAllFolders": True,
        "InvalidLoginAttemptCount": 0,
        "EnablePublicSharing": True,
        "RemoteClientBitrateLimit": 0,
        "AuthenticationProviderId": EMBY_AUTH_PROVIDER,
        "ExcludedSubFolders": [],
        "SimultaneousStreamLimit": 0,
        "EnabledDevices": [],
        "EnableAllDevices": True,
        "AllowCameraUpload": False,
        "AllowSharingPersonalItems": True,
    }


def user_configuration() -> Dict[str, Any]:
    """Emby 4.10 UserConfiguration（18 个属性）。"""
    return {
        "AudioLanguagePreference": "",
        "PlayDefaultAudioTrack": True,
        "SubtitleLanguagePreference": "",
        "ProfilePin": "",
        "DisplayMissingEpisodes": False,
        "SubtitleMode": "Smart",
        "OrderedViews": [],
        "LatestItemsExcludes": [],
        "MyMediaExcludes": [],
        "HidePlayedInLatest": True,
        "HidePlayedInMoreLikeThis": False,
        "HidePlayedInSuggestions": False,
        "RememberAudioSelections": True,
        "RememberSubtitleSelections": True,
        "EnableNextEpisodeAutoPlay": True,
        "ResumeRewindSeconds": 0,
        "IntroSkipMode": "ShowButton",
        "EnableLocalPassword": False,
    }


def user_dto(username: Optional[str] = None) -> Dict[str, Any]:
    """Emby UserDto（18 个属性）。Jellyfin 版只用来算 Id/Name。"""
    base = build_user_dto(username)
    return {
        "Name": base["Name"],
        "ServerId": server_id(),
        "ServerName": runtime.SERVER_NAME,
        "Prefix": "",
        "ConnectUserName": "",
        "DateCreated": "2024-01-01T00:00:00.0000000Z",
        "Id": base["Id"],
        "PrimaryImageTag": "stashtool",   # 非空让 Yamby 重拉头像
        "HasPassword": True,
        "HasConfiguredPassword": True,
        "EnableAutoLogin": False,
        "LastLoginDate": base.get("LastLoginDate") or "2024-01-01T00:00:00.0000000Z",
        "LastActivityDate": base.get("LastActivityDate") or "2024-01-01T00:00:00.0000000Z",
        "Configuration": user_configuration(),
        "Policy": policy(),
        "PrimaryImageAspectRatio": 1.0,
    }


def enrich_item_detail(item: Dict[str, Any]) -> Dict[str, Any]:
    """补齐真 Emby 条目详情里客户端会用、映射层没给的字段。"""
    if not isinstance(item, dict) or not item.get("Id"):
        return item
    item.setdefault("OriginalTitle", item.get("Name") or "")
    item.setdefault("Taglines", [])
    item.setdefault("TagItems", [])
    item.setdefault("RemoteTrailers", [])
    item.setdefault("LocalTrailerCount", 0)
    item.setdefault("LockedFields", [])
    item.setdefault("LockData", False)
    item.setdefault("SupportsSync", False)
    item.setdefault("ProductionLocations", [])
    item.setdefault("PresentationUniqueKey", item.get("Id"))
    item.setdefault("ForcedSortName", item.get("SortName") or item.get("Name") or "")
    item.setdefault("DisplayPreferencesId", hashlib.md5(str(item["Id"]).encode()).hexdigest())
    item.setdefault("DateModified", item.get("DateCreated") or "2024-01-01T00:00:00.0000000Z")
    item.setdefault("PrimaryImageAspectRatio", 0.6666666666666666)
    if item.get("CommunityRating") is None:
        raw = item.get("_Rating100")
        try:
            if raw:
                item["CommunityRating"] = round(float(raw) / 10.0, 1)
        except (TypeError, ValueError):
            pass
    if item.get("MimeType") is None:
        c = (item.get("Container") or "").lower()
        item["MimeType"] = {"mp4": "video/mp4", "mkv": "video/x-matroska",
                            "webm": "video/webm", "avi": "video/x-msvideo",
                            "wmv": "video/x-ms-wmv", "ts": "video/mp2t"}.get(c)
    if item.get("Width") is None or item.get("Height") is None:
        for st in item.get("MediaStreams") or []:
            if st.get("Type") == "Video":
                item.setdefault("Width", st.get("Width"))
                item.setdefault("Height", st.get("Height"))
                break
    srcs = item.get("MediaSources") or []
    if srcs and isinstance(srcs[0], dict):
        src = srcs[0]
        for k in ("Width", "Height", "Bitrate", "Size", "MimeType", "FileName", "BitDepth"):
            if src.get(k) is not None and item.get(k) is None:
                item[k] = src[k]
    return item


def apply_scene_aspect(item: Dict[str, Any], scene: Dict[str, Any],
                       crop_tags: Optional[List[str]] = None) -> Dict[str, Any]:
    """场景条目的 PrimaryImageAspectRatio 与「有没有预览片」。

    `poster_crop_tags` 里的场景 → 0.6667（2:3 竖版），其余 → 1.7778（16:9）。
    客户端的 card shape=auto 靠这个值算卡片高度，缺省会一律按竖版排。
    """
    try:
        names = {str(t.get("name") or "").strip().lower() for t in (scene.get("tags") or [])}
        crop = {str(t).strip().lower() for t in (crop_tags or [])}
        portrait = bool(crop) and bool(names & crop)
        item["PrimaryImageAspectRatio"] = (
            0.6666666666666666 if portrait else 1.7777777777777777)
        if (scene.get("paths") or {}).get("preview"):
            item["LocalTrailerCount"] = 1
    except Exception:  # 增强失败不影响主字段
        pass
    return item


# ---------------------------------------------------------------- 系统/文件夹 DTO

_EPOCH = "2024-01-01T00:00:00.0000000Z"


def public_info(server_name: str, version: str, local_address: str) -> Dict[str, Any]:
    """Emby `/System/Info/Public`（7 个属性，无 ProductName/OperatingSystem）。"""
    return {
        "LocalAddress": local_address,
        "LocalAddresses": [],
        "WanAddress": "",
        "RemoteAddresses": [],
        "ServerName": server_name,
        "Version": version,
        "Id": server_id(),
    }


def system_info(server_name: str, version: str, local_address: str,
                port: int, config_dir: str) -> Dict[str, Any]:
    """Emby `/System/Info`（36 个属性）。路径类字段给容器内约定值。"""
    base = public_info(server_name, version, local_address)
    return {
        **base,
        "CanLaunchWebBrowser": False,
        "CanSelfRestart": False,
        "CanSelfUpdate": False,
        "CompletedInstallations": [],
        "HardwareAccelerationRequiresPremiere": True,
        "HasImageEnhancers": False,
        "HasPendingRestart": False,
        "HasUpdateAvailable": False,
        "HttpServerPortNumber": port,
        "HttpsPortNumber": port,
        "SupportsHttps": False,
        "IsInMaintenanceMode": False,
        "IsShuttingDown": False,
        "OperatingSystem": "",
        "OperatingSystemDisplayName": "Linux",
        "PackageName": "Emby Server",
        "SupportsAutoRunAtStartup": False,
        "SupportsLibraryMonitor": True,
        "SupportsLocalPortConfiguration": True,
        "SupportsWakeServer": True,
        "SystemUpdateLevel": "Release",
        "WakeOnLanInfo": [],
        "WebSocketPortNumber": port,
        "CachePath": f"{config_dir}/cache",
        "InternalMetadataPath": f"{config_dir}/metadata",
        "ItemsByNamePath": f"{config_dir}/metadata",
        "LogPath": f"{config_dir}/logs",
        "ProgramDataPath": config_dir,
        "TranscodingTempPath": f"{config_dir}/cache/transcodes",
    }


def library_subviews(collection_type: Optional[str]) -> List[str]:
    """媒体库条目的 `Subviews`（照 上游 sjp 逐字，含重复项）。

    网页端 `HomeVideosView.getTabs()` 直接读 `this.item.Subviews` 并 `.includes(...)`；
    缺这个键就抛 `Cannot read properties of undefined (reading 'includes')`，
    整个库页停在「重试」。上游 sjp 对每个库都回同一组值（movies 出现两次，
    客户端据此排布「影片/推荐/预告片」三个 tab）。
    """
    ct = (collection_type or "movies").lower()
    if ct == "tvshows":
        return ["tvshows", "collections", "genres", "tvshows", "folders"]
    if ct == "music":
        return ["music", "albums", "artists", "genres", "folders"]
    return ["movies", "collections", "genres", "movies", "folders"]


def folder_dto(item_id: str, name: str, collection_type: str = "movies",
               parent_id: str = "", image_tag: Optional[str] = None,
               subviews: Optional[List[str]] = None,
               child_count: Optional[int] = None) -> Dict[str, Any]:
    """Emby CollectionFolder（32 个属性）。

    `image_tag` 是磁贴封面图版本（库封面换了要换这个值，客户端才会重新取图）。
    `subviews` / `child_count` 只给「库条目详情」（`/Items/{库id}`）用：
    Views 列表里的磁贴 上游 sjp 不带这两个键，带了会与上游 sjp 结构不一致。
    """
    digest = hashlib.md5(item_id.encode()).hexdigest()
    etag = digest[:16]
    dto: Dict[str, Any] = {
        "Name": name,
        "Id": item_id,
        "ServerId": server_id(),
        "Etag": etag,
        "DateCreated": _EPOCH,
        "CanDelete": False,
        "CanDownload": False,
        "SortName": name,
        "ExternalUrls": [],
        "Path": f"/{item_id}",
        "Taglines": [],
        "Genres": [],
        "RemoteTrailers": [],
        "ProviderIds": {},
        "Type": "CollectionFolder",
        "CollectionType": collection_type,
        "IsFolder": True,
        "PrimaryImageAspectRatio": 1.7777777777777777,
        "DisplayPreferencesId": hashlib.md5(f"{item_id}:display".encode()).hexdigest(),
        "Tags": [],
        "ImageTags": {"Primary": image_tag or etag},
        "BackdropImageTags": [],
        "ImageBlurHashes": {},
        "LockedFields": [],
        "LockData": False,
        "UserData": {"PlaybackPositionTicks": 0, "IsFavorite": False, "Played": False},
        "ParentId": parent_id,
        "Guid": hashlib.md5(f"{item_id}:display".encode()).hexdigest(),
        "PresentationUniqueKey": item_id,
        "DateModified": _EPOCH,
        "ForcedSortName": name,
        "SupportsSync": False,
    }
    if subviews is not None:
        dto["Subviews"] = list(subviews)
        if child_count is not None:
            dto["ChildCount"] = int(child_count)
            dto["RecursiveItemCount"] = int(child_count)
    return dto


def boxset_dto(item_id: str, name: str, *, scene_count: int = 0,
               image: bool = True, birthdate: Optional[str] = None,
               favorite: bool = False, sort_name: Optional[str] = None,
               parent_id: str = "", created_at: Optional[str] = None) -> Dict[str, Any]:
    """演员/片商/合集磁贴里的子项：Emby 侧统一是 BoxSet 文件夹（上游 sjp 实测 16 键）。

    Performer 版本多 PremiereDate/ProductionYear（由 birthdate 推出），
    Studio/Group 版没有这两键 —— 与 sjp endpoints/items.py 的构造逐字一致。
    """
    dto: Dict[str, Any] = {
        "Name": name,
        "SortName": sort_name if sort_name is not None else name,
        "Id": item_id,
        "ServerId": server_id(),
        "Type": "BoxSet",
        "IsFolder": True,
        "CollectionType": "movies",
        "ChildCount": int(scene_count or 0),
        "RecursiveItemCount": int(scene_count or 0),
        "PrimaryImageAspectRatio": 0.6667,
        "BackdropImageTags": [],
        "UserData": {"PlaybackPositionTicks": 0, "PlayCount": 0,
                     "IsFavorite": bool(favorite), "Played": False, "Key": item_id},
        "ImageTags": {"Primary": "img"} if image else {},
        "ImageBlurHashes": {"Primary": {"img": "000000"}} if image else {},
    }
    if parent_id:
        dto["ParentId"] = parent_id
    if created_at:
        try:
            dto["DateCreated"] = (
                datetime.fromisoformat(created_at)
                .astimezone(timezone.utc)
                .strftime("%Y-%m-%dT%H:%M:%S")
                + ".0000000Z"
            )
        except (ValueError, TypeError):
            pass
    if birthdate:
        bd = birthdate
        if len(bd) == 4:
            bd = f"{bd}-01-01"
        elif len(bd) == 7:
            bd = f"{bd}-01"
        dto["PremiereDate"] = f"{bd}T00:00:00.0000000Z"
        dto["ProductionYear"] = int(bd[:4])
    return dto


def root_item_dto(child_count: int, name: str = "媒体库") -> Dict[str, Any]:
    """`/Users/{uid}/Items/Root` —— Folder 型 BaseItemDto（不是 CollectionFolder）。

    上游 sjp 实测 26 键：没有 Etag/Guid/ParentId/PresentationUniqueKey/RemoteTrailers/
    SupportsSync，CollectionType 是显式 null；多了 LocationType/PlayAccess/
    ScreenshotImageTags/SpecialFeatureCount，UserData 带 Key/PlayCount/UnplayedItemCount。
    条目 Id 是上游写死的 `ROOT_ITEM_ID`（客户端首页按它重建导航），不是 SERVER_ID；
    Name/SortName 固定「媒体库」，与 SERVER_NAME 无关。
    """
    return {
        "Name": name,
        "ServerId": server_id(),
        "Id": ROOT_ITEM_ID,
        "IsFolder": True,
        "Type": "Folder",
        "CollectionType": None,
        "ChildCount": int(child_count),
        "SortName": name,
        "ForcedSortName": name,
        "Path": "/",
        "DateCreated": _EPOCH,
        "CanDelete": False,
        "CanDownload": False,
        "PlayAccess": "Full",
        "DisplayPreferencesId": ROOT_ITEM_ID,
        "Tags": [],
        "Genres": [],
        "ExternalUrls": [],
        "ProviderIds": {},
        "ImageTags": {},
        "BackdropImageTags": [],
        "ScreenshotImageTags": [],
        "ImageBlurHashes": {},
        "LocationType": "FileSystem",
        "LockedFields": [],
        "LockData": False,
        "SpecialFeatureCount": 0,
        "UserData": {
            "PlaybackPositionTicks": 0,
            "PlayCount": 0,
            "IsFavorite": False,
            "Played": False,
            "Key": ROOT_ITEM_ID,
            "UnplayedItemCount": int(child_count),
        },
    }

# Emby 首页 Root 条目的固定 Id：上游 sjp 实测就是这四个字符（72 6f 6f 74 = "root"）。
# 写成 hex 是为了不让任何脱敏/占位层把它改写掉。
ROOT_ITEM_ID = bytes.fromhex("726f6f74").decode()
