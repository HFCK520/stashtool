#!/usr/bin/env python3
"""把 dist/ 里的构建产物写回 stashtool 的「个性化管理」存储。

目标文件：仓库的 `config/customcssjs.json`（= 容器里的 {config}/customcssjs.json，
形状 `{"customjs":[{name,description,state,content,date}], "customcss":[…]}`）。
可用环境变量 `STASHTOOL_CONFIG_DIR` 指向别的配置目录。

默认只做演练（dry-run）：读完线上 JSON，报告每个条目会被替换成哪个文件、
新旧大小差多少，不写任何东西。加 --apply 才真正写入，并且先备份。

用法：
    python3 tools/deploy.py                    # 演练
    python3 tools/deploy.py --apply            # 备份 + 写入
    python3 tools/deploy.py --apply --only preview-timeline
    python3 tools/deploy.py --apply --add-missing   # 线上缺条目时补建

写入方式：临时文件 + os.replace（与 stashtool/emby/custom_store.py 一致），
写完回读逐条逐字节校验。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
CONFIG_DIR = Path(os.environ.get(
    "STASHTOOL_CONFIG_DIR", str(BASE_DIR.parent / "config")))
TARGET = CONFIG_DIR / "customcssjs.json"
FIELD = "customjs"


def read_store() -> dict:
    if not TARGET.exists():
        return {FIELD: [], "customcss": []}
    return json.loads(TARGET.read_text(encoding="utf-8"))


def write_store(payload: dict) -> None:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    tmp = TARGET.with_suffix(TARGET.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=1),
                   encoding="utf-8")
    os.replace(tmp, TARGET)


def backup_store() -> Path:
    stamp = time.strftime("%Y%m%d_%H%M%S")
    dst = TARGET.with_name(TARGET.name + f".bak.{stamp}_jscss")
    dst.write_bytes(TARGET.read_bytes())
    return dst


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="真正写入（先备份）")
    ap.add_argument("--only", action="append", default=[],
                    help="只处理指定 id（可多次）")
    ap.add_argument("--add-missing", action="store_true",
                    help="线上没有的条目就新建")
    args = ap.parse_args()

    manifest = json.loads((BASE_DIR / "dist" / "manifest.json").read_text(encoding="utf-8"))
    plans = {}
    for path in sorted((BASE_DIR / "entries").glob("*.json")):
        plan = json.loads(path.read_text(encoding="utf-8"))
        plans[plan["id"]] = plan

    store = read_store()
    items = store.setdefault(FIELD, [])
    by_name = {item.get("name"): item for item in items}

    changes = []
    for entry in manifest:
        ident = entry["id"]
        if args.only and ident not in args.only:
            continue
        plan = plans[ident]
        dist_path = BASE_DIR / "dist" / entry["dist"]
        if not dist_path.exists():
            print(f"！ {ident}: 缺 {dist_path}，先跑 node build.mjs")
            return 1
        content = dist_path.read_text(encoding="utf-8")
        name = entry["entryName"] or plan["entryName"]
        description = entry["description"] or plan["description"]

        item = by_name.get(name)
        if item is None:
            if not args.add_missing:
                print(f"！ {ident}: 存储里没有名为「{name}」的条目"
                      "（要新建加 --add-missing）")
                return 1
            item = {"name": name, "description": description,
                    "state": "forced_on", "content": ""}
            items.append(item)
            by_name[name] = item
            changes.append((ident, name, 0, len(content), "新建"))
            item["content"] = content
            item["date"] = time.strftime("%Y-%m-%d %H:%M")
            continue

        old_len = len(item.get("content", ""))
        if item.get("content") == content:
            print(f"= {ident}: 「{name}」内容已是最新，跳过")
            continue
        item["content"] = content
        item["description"] = description
        item["date"] = time.strftime("%Y-%m-%d %H:%M")
        changes.append((ident, name, old_len, len(content), "替换"))

    if not changes:
        print("没有需要写入的条目。")
        return 0

    print(f"{'id':20} {'条目':16} {'旧':>8} {'新':>8}  动作")
    for ident, name, old, new, action in changes:
        print(f"{ident:20} {name:16} {old:8} {new:8}  {action}")

    if not args.apply:
        print("\n（演练：加 --apply 才写入）")
        return 0

    bak = backup_store()
    print(f"\n已备份 → {bak}")
    write_store(store)

    # 回读校验：条目内容与 dist 文件逐字节一致
    after = read_store()
    after_by_name = {item.get("name"): item for item in after.get(FIELD, [])}
    bad = []
    for entry in manifest:
        if args.only and entry["id"] not in args.only:
            continue
        name = entry["entryName"]
        expected = (BASE_DIR / "dist" / entry["dist"]).read_text(encoding="utf-8")
        if after_by_name.get(name, {}).get("content") != expected:
            bad.append(name)
    if bad:
        print("✗ 回读校验失败：" + ", ".join(bad))
        return 1
    print("✓ 写入完成，回读逐字节一致。浏览器强制刷新（Ctrl+Shift+R）后生效。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
