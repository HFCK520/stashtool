"""客户端 SortBy（Emby 语义）→ Stash 实体排序字段。

三条纪律（都是踩过的坑）：

1. **Stash 每种实体只接受固定几个 sort 字段**，传错直接 GraphQL 报错
   （`invalid sort: play_count` on findMovies）→ 场景列表 500、面板接口
   被兜底成空列表。所以未知/不适用的 SortBy 必须回落到该实体一定存在的
   字段（name / created_at），不能原样透传。
   实测可用的 sort（Stash v0.31）：
     场景：title created_at date duration rating play_count last_played_at
           resolution bitrate filesize path framerate random updated_at file_mod_time
     演员：name created_at rating play_count last_played_at random birthdate
           updated_at measurements height weight
     工作室：name created_at rating random updated_at
     合集：name created_at date duration rating random updated_at
2. 同一 SortBy 在不同实体上语义不同（PlayCount 在场景/演员有、工作室和
   合集没有），所以映射表按实体分开。
3. 两个 Stash 没有对应字段的语义交回上层做 Python 侧排序，用标记表示：
   ALWAYS_EARLIEST（演员最早参演作品日期）、PERFORMER_RUNTIME（演员参演
   作品总时长）。上游 sjp 同款做法。
"""
from __future__ import annotations

from typing import List, Optional

# Python 侧排序标记（不是合法的 Stash sort 字段）
MARKER_EARLIEST = "_earliest_scene_date"
MARKER_RUNTIME = "_performer_runtime"

_SCENE = {
    "sortname": "title", "name": "title", "originaltitle": "title",
    "premieredate": "date", "productionyear": "date",
    "datecreated": "created_at", "datelastcontentadded": "created_at",
    "filemodtime": "file_mod_time", "updatedate": "updated_at",
    "dateplayed": "last_played_at",
    "runtime": "duration",
    "communityrating": "rating", "criticrating": "rating",
    "playcount": "play_count",
    "resolution": "resolution",
    "totalbitrate": "bitrate", "bitrate": "bitrate",
    "size": "filesize", "filesize": "filesize",
    "isfolder": "path", "filename": "path",
    "framerate": "framerate",
    "random": "random",
}

_PERFORMER = {
    "sortname": "name", "name": "name",
    "datecreated": "created_at", "datelastcontentadded": "created_at",
    "productionyear": "birthdate",
    "premieredate": MARKER_EARLIEST,
    "runtime": MARKER_RUNTIME,
    "playcount": "play_count",
    "dateplayed": "last_played_at",
    "communityrating": "rating", "criticrating": "rating",
    "random": "random",
}

_STUDIO = {
    "sortname": "name", "name": "name",
    # 工作室没有 date / duration / play_count：一律回落入库时间或名字
    "datecreated": "created_at", "datelastcontentadded": "created_at",
    "premieredate": "created_at", "productionyear": "created_at",
    "communityrating": "rating", "criticrating": "rating",
    "random": "random",
}

_GROUP = {
    "sortname": "name", "name": "name",
    "datecreated": "created_at", "datelastcontentadded": "created_at",
    "premieredate": "date", "productionyear": "date",
    "runtime": "duration",
    "communityrating": "rating", "criticrating": "rating",
    "random": "random",
}

_MAPS = {
    "scenes": (_SCENE, "created_at"),
    "performer": (_PERFORMER, "name"),
    "studio": (_STUDIO, "name"),
    "group": (_GROUP, "name"),
}


def sort_parts(sort_by: str) -> List[str]:
    """SortBy 的多段值（客户端会发 `ProductionYear,PremiereDate,SortName`）。"""
    return [p.strip().lower() for p in str(sort_by or "").split(",") if p.strip()]


def sort_field(raw: str, kind: str = "scenes") -> Optional[str]:
    """单个 SortBy 首段 → Stash 字段；未知值（含 `default`）返回 None。

    None 表示「客户端没给有效排序」：调用方按该库的默认排序（场景库＝
    入库时间倒序、标签库＝播放次数、磁贴库＝名字）处理——上游 sjp 也是这么做的
    （`sort_mapping.get(sort_by, default_sort)`）。
    """
    table, _fallback = _MAPS.get(kind, _MAPS["scenes"])
    parts = sort_parts(raw)
    if not parts:
        return None
    return table.get(parts[0])


def folder_sort_field(sort_by: str, kind: str = "performer",
                      markers: bool = True) -> str:
    """演员/工作室/合集：多段 SortBy 里出现 premieredate 时按最早作品日期排（上游 sjp 口径）。

    上游 sjp 的 `get_stash_sort_params` 对演员库检查**所有**段落而不只是首段：
    Yamby 发的是 `ProductionYear,PremiereDate,SortName`，语义是「首映日期」，
    所以落到 Python 侧的最早参演作品日期排序。

    `markers=False` 用于不愿做聚合排序的平面列表（`/Persons`、`/Studios`
    面板）：标记回落成该实体真实存在的字段。
    """
    parts = sort_parts(sort_by)
    table, fallback = _MAPS.get(kind, _MAPS["performer"])
    if kind == "performer" and "premieredate" in parts and parts and parts[0] in (
            "premieredate", "productionyear"):
        field = MARKER_EARLIEST
    else:
        key = parts[0] if parts else ""
        field = table.get(key, fallback)
    if not markers:
        # 聚合排序要全库扫描：面板列表不支持，回落到真实字段
        return {MARKER_EARLIEST: "created_at", MARKER_RUNTIME: "name"}.get(field, field)
    return field


def sort_direction(order: str, default: str = "ASC") -> str:
    """SortOrder（可能是 `Descending,Descending,Ascending`）→ ASC/DESC。"""
    raw = str(order or "").strip().lower()
    if not raw:
        return default
    return "DESC" if raw.startswith("desc") else "ASC"
