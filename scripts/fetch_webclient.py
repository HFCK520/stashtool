#!/usr/bin/env python3
"""从你自己的 Emby 服务器抽取网页客户端，放到 `stashtool/webclient/`。

本仓库**不分发** Emby 的网页客户端（`/web/**` 那套 js/css/语言包属于 Emby
服务端，不能随本仓库再发布），所以网页端要由使用者从自己已经在跑的 Emby
实例里抽一份出来。抽完之后 `/web/**` 全部由本服务本地托管，运行时不再依赖
那台 Emby。

两种取法：

    # 1) 从正在运行的 Emby 抽（推荐；文件清单见 scripts/webclient_manifest.txt）
    python3 scripts/fetch_webclient.py --source http://127.0.0.1:8096

    # 2) 从本地目录抽（例如 docker cp embyserver:/system/dashboard-ui ./ui）
    python3 scripts/fetch_webclient.py --from-dir ./ui

没有现成 Emby 的话，临时起一个只用来抽文件即可：

    docker run -d --rm --name emby-tmp -p 8096:8096 emby/embyserver:latest
    python3 scripts/fetch_webclient.py --source http://127.0.0.1:8096
    docker stop emby-tmp

抽取内容只落本地目录，会被 `.gitignore` 忽略（`stashtool/webclient/`）。
"""
from __future__ import annotations

import argparse
import os
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
MANIFEST = Path(__file__).resolve().parent / "webclient_manifest.txt"
DEST = REPO / "stashtool" / "webclient"

# Emby 网页端里「插件设置页」这 13 个资源也是上游字节，同样不随仓库分发。
# 只在 --plugin-pages 时抽，且需要一台装了对应插件（CustomCssJS / sjp）的实例。
PLUGIN_PAGES = {
    "customcssjs": "customcssjs.html",
    "customcssjsjs": "customcssjsjs.js",
    "customcssjs_update": "customcssjs_update.html",
    "customcssjs_updatejs": "customcssjs_updatejs.js",
    "customcssjs_provider": "customcssjs_provider.html",
    "customcssjs_providerjs": "customcssjs_providerjs.js",
    "customcssjs_provider_update": "customcssjs_provider_update.html",
    "customcssjs_provider_updatejs": "customcssjs_provider_updatejs.js",
    "customcssjs_ace": "customcssjs_ace.js",
    "customcssjs_ace_worker-css": "customcssjs_ace_worker-css.js",
    "customcssjs_ace_worker-javascript": "customcssjs_ace_worker-javascript.js",
    "sjp_admin": "sjp_admin.html",
    "sjp_adminjs": "sjp_adminjs.js",
}
PLUGIN_DEST = REPO / "stashtool" / "emby" / "plugin_pages"


def load_manifest() -> list[str]:
    if not MANIFEST.is_file():
        sys.exit(f"缺少文件清单：{MANIFEST}")
    out = []
    for line in MANIFEST.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            out.append(line.lstrip("/"))
    return out


def fetch_url(url: str, timeout: float = 30.0) -> tuple[int, bytes]:
    req = urllib.request.Request(url, headers={"User-Agent": "stashtool-fetch-webclient"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 — 用户自己给的地址
        return resp.status, resp.read()


def grab(source: str, rel: str) -> tuple[str, str]:
    url = f"{source.rstrip('/')}/web/{rel}"
    try:
        status, body = fetch_url(url)
    except urllib.error.HTTPError as exc:
        return rel, f"HTTP {exc.code}"
    except Exception as exc:  # noqa: BLE001
        return rel, f"ERROR {exc}"
    # Emby 对缺失资源会回 200 + 一段 HTML（部分版本），按内容挡一下
    if rel.endswith((".js", ".mjs")) and body[:200].lstrip().lower().startswith(b"<!doctype"):
        return rel, "NOT_FOUND(html)"
    path = DEST / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)
    return rel, "ok"


def from_source(source: str, workers: int) -> tuple[list[str], list[str]]:
    files = load_manifest()
    ok, bad = [], []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for rel, state in pool.map(lambda r: grab(source, r), files):
            (ok if state == "ok" else bad).append(rel if state == "ok" else f"{rel} ({state})")
    return ok, bad


def from_dir(src: Path) -> tuple[list[str], list[str]]:
    ok, bad = [], []
    for rel in load_manifest():
        path = src / rel
        if path.is_file():
            dest = DEST / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(path.read_bytes())
            ok.append(rel)
        else:
            bad.append(f"{rel} (missing)")
    return ok, bad


def grab_plugin_pages(source: str) -> tuple[list[str], list[str]]:
    ok, bad = [], []
    for name, filename in PLUGIN_PAGES.items():
        url = f"{source.rstrip('/')}/web/ConfigurationPage?name={name}"
        try:
            status, body = fetch_url(url)
        except urllib.error.HTTPError as exc:
            bad.append(f"{name} (HTTP {exc.code})")
            continue
        except Exception as exc:  # noqa: BLE001
            bad.append(f"{name} (ERROR {exc})")
            continue
        head = body[:400].lstrip().lower()
        if not body or head.startswith(b"<!doctype html") and filename.endswith(".js"):
            bad.append(f"{name} (类型不对)")
            continue
        PLUGIN_DEST.mkdir(parents=True, exist_ok=True)
        (PLUGIN_DEST / filename).write_bytes(body)
        ok.append(name)
    return ok, bad


def main() -> None:
    ap = argparse.ArgumentParser(description="从 Emby 抽取网页客户端到 stashtool/webclient/")
    ap.add_argument("--source", help="正在运行的 Emby 地址，如 http://127.0.0.1:8096")
    ap.add_argument("--from-dir", help="本地 dashboard-ui 目录（docker cp 出来的那份）")
    ap.add_argument("--workers", type=int, default=8, help="并发数（默认 8）")
    ap.add_argument("--plugin-pages", action="store_true",
                    help="顺带抽插件设置页（需要装 CustomCssJS / sjp 的实例，可选）")
    args = ap.parse_args()

    if not args.source and not args.from_dir:
        ap.error("要么 --source，要么 --from-dir")

    DEST.mkdir(parents=True, exist_ok=True)
    if args.from_dir:
        src = Path(args.from_dir).expanduser().resolve()
        if not src.is_dir():
            sys.exit(f"目录不存在：{src}")
        ok, bad = from_dir(src)
    else:
        ok, bad = from_source(args.source, args.workers)

    if args.plugin_pages and args.source:
        pok, pbad = grab_plugin_pages(args.source)
        print(f"插件页：成功 {len(pok)}，失败 {len(pbad)}")
        for item in pbad:
            print("  失败", item)

    print(f"网页客户端：成功 {len(ok)}，失败 {len(bad)}")
    for item in bad[:20]:
        print("  失败", item)
    if len(bad) > 20:
        print(f"  …还有 {len(bad) - 20} 条")
    if "index.html" in " ".join(bad):
        print("\nindex.html 没抽到：确认 --source 指向的是一台能打开 /web/index.html 的 Emby。")
        sys.exit(1)
    print(f"\n完成：{DEST}")
    print("重启服务后访问 http://<host>:<PORT>/web/index.html")


if __name__ == "__main__":
    main()
