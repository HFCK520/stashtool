"""演员聚合排序数据（Stash 没有对应排序字段的两种语义）。

- `earliest_scene_dates`: performer_id → 最早参演作品的 date（YYYY-MM-DD）
- `performer_runtime`:   performer_id → 参演作品总时长（秒）

一次全量场景扫描同时填两张表（Scene 类型没有 duration 字段，时长在
`files[].duration`，多文件场景取第一个有值的），结果缓存 1 小时。
本库 28k 场景约 3 秒；用全局锁串行，避免并发请求同时扫库把 NAS 打满。
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Any, Dict, Tuple

log = logging.getLogger("stashtool.emby")

_TTL_SECONDS = 3600
_state: Dict[str, Any] = {"ts": 0.0, "dates": {}, "durations": {}}
_lock = asyncio.Lock()


async def _scan(stash) -> None:
    # 必须绕开公共模式的查询改写：聚合表是「全库口径」，被屏蔽标签/无封面
    # 过滤掉的场景不会参与聚合，否则演员会被算成「没有作品日期」，排序全错，
    # 而且这份错数据还要缓存 1 小时。
    from ..public_filter import public_bypass
    with public_bypass():
        data = await stash.query(
            "query { findScenes(filter: {per_page: -1}) { scenes {"
            " date files { duration } performers { id } } } }")
    scenes = ((data.get("findScenes") or {}).get("scenes") or [])
    dates: Dict[str, str] = {}
    durations: Dict[str, float] = {}
    for scene in scenes:
        day = (scene.get("date") or "").strip()
        seconds = 0.0
        for f in scene.get("files") or []:
            try:
                seconds = float(f.get("duration") or 0.0)
            except (TypeError, ValueError):
                seconds = 0.0
            if seconds > 0:
                break
        for person in scene.get("performers") or []:
            pid = person.get("id")
            if not pid:
                continue
            if day and (pid not in dates or day < dates[pid]):
                dates[pid] = day
            if seconds > 0:
                durations[pid] = durations.get(pid, 0.0) + seconds
    _state["dates"] = dates
    _state["durations"] = durations
    _state["ts"] = time.monotonic()
    log.info("演员聚合排序数据已刷新：%s 位有日期、%s 位有时长",
             len(dates), len(durations))


async def _ensure(stash) -> None:
    if _state["ts"] and time.monotonic() - _state["ts"] < _TTL_SECONDS:
        return
    async with _lock:
        if _state["ts"] and time.monotonic() - _state["ts"] < _TTL_SECONDS:
            return
        try:
            await _scan(stash)
        except Exception as exc:  # noqa: BLE001 —— 聚合失败不该让列表挂掉
            log.warning("演员聚合排序数据刷新失败：%s", exc)
            if not _state["ts"]:
                _state["ts"] = time.monotonic()  # 别每个请求都重试扫库


async def earliest_scene_dates(stash) -> Dict[str, str]:
    await _ensure(stash)
    return _state["dates"]


async def performer_runtime(stash) -> Dict[str, float]:
    await _ensure(stash)
    return _state["durations"]


def stats() -> Tuple[int, int]:
    """(有日期的演员数, 有时长的演员数)——给体检/日志用。"""
    return len(_state["dates"]), len(_state["durations"])
