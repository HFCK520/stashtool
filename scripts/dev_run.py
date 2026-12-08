"""开发启动器：起本机开发服务（配置落 config-dev/，不入库）。

连接信息优先用环境变量；如果给了旧 sjp 的 conf 文件（SJP_CONF=/path/to/conf），
会从里面读 STASH_URL / STASH_API_KEY 等，省得每次手打，且不落盘密钥。

    STASH_URL=http://127.0.0.1:9997 STASH_API_KEY=... python3 scripts/dev_run.py --port 18096
    SJP_CONF=/path/to/stash_jellyfin_proxy.conf python3 scripts/dev_run.py --port 18096 --reload
"""
from __future__ import annotations

import os
import re
import sys

CONF = os.environ.get("SJP_CONF", "")
KEYS = ("STASH_URL", "STASH_API_KEY", "STASH_VERIFY_TLS", "SJS_USER", "SJS_PASSWORD")


def _load_legacy() -> None:
    if not CONF or not os.path.exists(CONF):
        return
    text = open(CONF, "r", encoding="utf-8", errors="replace").read()
    for key in KEYS:
        if os.environ.get(key):
            continue
        match = re.search(rf'^\s*{key}\s*=\s*"?([^"\n]*)"?\s*$', text, re.M)
        if match and match.group(1).strip():
            os.environ[key] = match.group(1).strip()


def main() -> None:
    _load_legacy()
    port = 18096
    if "--port" in sys.argv:
        port = int(sys.argv[sys.argv.index("--port") + 1])
    os.environ.setdefault("STASHTOOL_CONFIG_DIR",
                          os.path.join(os.path.dirname(os.path.dirname(__file__)), "config-dev"))
    import uvicorn
    reload_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "stashtool")
    uvicorn.run("stashtool.app:app", host="0.0.0.0", port=port, log_level="info",
                reload="--reload" in sys.argv, reload_dirs=[reload_dir])


if __name__ == "__main__":
    main()
