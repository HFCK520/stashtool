"""Stash 对象 → Emby/Jellyfin DTO 的映射层（移植自 sjp，逻辑保持逐函数对齐）。"""
from .user import build_user_dto

__all__ = ["build_user_dto"]
