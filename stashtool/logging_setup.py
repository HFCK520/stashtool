"""日志：控制台 + /config/logs/stashtool.log（按大小滚动，份数可配）。"""
from __future__ import annotations

import logging
import logging.handlers
import os


def setup_logging(settings) -> None:
    level_name = str(settings.get("LOG_LEVEL") or "INFO").upper()
    level = getattr(logging, level_name, logging.INFO)
    log_dir = os.path.join(settings.config_dir, "logs")
    os.makedirs(log_dir, exist_ok=True)

    root = logging.getLogger()
    root.setLevel(level)
    for handler in list(root.handlers):
        root.removeHandler(handler)

    fmt = logging.Formatter("%(asctime)s %(levelname)s %(name)s - %(message)s")

    console = logging.StreamHandler()
    console.setFormatter(fmt)
    root.addHandler(console)

    file_handler = logging.handlers.RotatingFileHandler(
        os.path.join(log_dir, "stashtool.log"),
        maxBytes=int(settings.get("LOG_MAX_SIZE_MB") or 10) * 1024 * 1024,
        backupCount=int(settings.get("LOG_BACKUP_COUNT") or 3),
        encoding="utf-8",
    )
    file_handler.setFormatter(fmt)
    root.addHandler(file_handler)
