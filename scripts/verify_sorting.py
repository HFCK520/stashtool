#!/usr/bin/env python3
"""排序等价检查：上游 sjp（生产环境） ↔ stashtool。

媒体库页的排序菜单由客户端固定生成，选项本身两边一样；能不能排对
取决于服务端把 SortBy 映射成什么 Stash 排序字段。Stash 对每类实体只
接受固定几个 sort 字段，传错直接报错（场景列表 500、面板接口静默空
列表），所以这个脚本按库 × SortBy × 方向逐条对拍首 N 条是否同名同序。

用法（容器部署）：
    SJP_TOKEN=$(docker exec stash-jellyfin-proxy-zh sh -c \
        'grep -E "^ACCESS_TOKEN" /config/stash_jellyfin_proxy.conf | head -1 | sed "s/.*=\\s*//;s/\\\"//g"')
    PYTHONPATH=. python3 scripts/verify_sorting.py --token "$SJP_TOKEN"

默认 --a http://127.0.0.1:8078、--b http://127.0.0.1:18098（容器映射端口）。
库按**名字**配对（不写死库 id，两边 id 体系本来就不同）。

退出码：0 = 无意外差异；1 = 有意外差异（随机序与已知改进项不算）。
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.parse
import urllib.request

# 客户端排序菜单会发的 SortBy（Emby 网页端 / Yamby 实测集合）
SORT_BYS = [
    "SortName", "DateCreated", "PremiereDate", "ProductionYear", "Runtime",
    "PlayCount", "DatePlayed", "CommunityRating", "CriticRating",
    "Resolution", "TotalBitrate", "Size", "DateLastContentAdded",
    "OriginalTitle", "IsFolder", "Framerate", "default",
]

# 两边本来就不同、且不可能相同的：随机序、空排序（各库默认序）
SKIP = {("随机", "Random")}

# 我们比 上游 sjp 更完整的项：上游 sjp 对这几个 SortBy 在磁贴库上直接回落名字序，
# 我们真的按 Stash 字段排。保持我们这边（不是回归）。
INTENDED = {
    ("演员", "CriticRating"), ("工作室", "CriticRating"), ("合集", "CriticRating"),
    ("演员", "PlayCount"), ("演员", "DatePlayed"),
}

MAX_LIBS = 8
HEAD = 4


def http_json(base: str, path: str, token: str):
    url = base.rstrip("/") + path
    req = urllib.request.Request(url, headers={"X-Emby-Token": token})
    with urllib.request.urlopen(req, timeout=180) as resp:
        return json.loads(resp.read())


def user_id(base: str, token: str) -> str:
    users = http_json(base, "/Users", token)
    if not users:
        raise SystemExit(f"{base}: /Users 为空")
    return users[0]["Id"]


def libraries(base: str, token: str) -> dict:
    uid = user_id(base, token)
    views = http_json(base, f"/Users/{uid}/Views", token)
    return {i["Name"]: i["Id"] for i in views.get("Items") or []}


def head_names(base: str, token: str, uid: str, lib_id: str,
               sort_by: str, order: str) -> list:
    args = {"ParentId": lib_id, "Recursive": "true", "SortBy": sort_by,
            "SortOrder": order, "Limit": HEAD}
    data = http_json(base, f"/Users/{uid}/Items?" + urllib.parse.urlencode(args), token)
    return [i.get("Name") or "" for i in data.get("Items") or []]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--a", default="http://127.0.0.1:8078", help="基准（sjp 生产）")
    ap.add_argument("--b", default="http://127.0.0.1:18098", help="对照（stashtool）")
    ap.add_argument("--token", required=True, help="两侧 ACCESS_TOKEN（已统一）")
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()

    libs_a = libraries(args.a, args.token)
    libs_b = libraries(args.b, args.token)
    uid_a, uid_b = user_id(args.a, args.token), user_id(args.b, args.token)
    shared = [n for n in libs_a if n in libs_b][:MAX_LIBS]
    if not shared:
        raise SystemExit("两边没有同名库，先确认连接的是同一个 Stash")

    same = diff = intended = failed = 0
    for name in shared:
        for sort_by in SORT_BYS:
            if (name, sort_by) in SKIP:
                continue
            for order in ("Ascending", "Descending"):
                try:
                    left = head_names(args.a, args.token, uid_a, libs_a[name], sort_by, order)
                    right = head_names(args.b, args.token, uid_b, libs_b[name], sort_by, order)
                except Exception as exc:  # noqa: BLE001
                    failed += 1
                    print(f"ERR  {name} / {sort_by} / {order}: {exc}")
                    continue
                if left == right:
                    same += 1
                elif (name, sort_by) in INTENDED:
                    intended += 1
                    if args.verbose:
                        print(f"已知差异 {name} / {sort_by} / {order}")
                        print(f"   上游 sjp : {left[:HEAD]}")
                        print(f"   本仓库: {right[:HEAD]}")
                else:
                    diff += 1
                    print(f"DIFF {name} / {sort_by} / {order}")
                    print(f"   上游 sjp : {left[:HEAD]}")
                    print(f"   本仓库: {right[:HEAD]}")

    total = same + intended + diff
    print(f"\n== {same}/{total} 一致，已知差异 {intended}，意外差异 {diff}，出错 {failed}")
    return 0 if diff == 0 and failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
