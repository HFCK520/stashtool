"""上游 sjp（生产环境）↔ stashtool 等价性对比。

    python3 scripts/compare_sjp.py --a http://sjp.local:8078 \
                                   --b http://127.0.0.1:18096 --token <ACCESS_TOKEN>

这是「两者效果完全相等」的验收工具，也是后续每次改动的回归基线：
新端点上线 → 在 CASES 里加一条 → 跑一遍。

对比口径
- **结构必须一致**：JSON 的键集合、每级类型、数组是否为空、TotalRecordCount 的有无。
- **值差异单独列出**：配置不同（SERVER_ID/名称/ID 前缀）导致的差异记为 VALUE，不算 FAIL，
  但会打印出来，避免把真差异混进「配置差」。
- 二进制（图片/流）只比状态码、Content-Type、字节数数量级。
"""
from __future__ import annotations

import argparse
import json
import sys
from typing import Any, Dict, List, Tuple

import httpx

# 随请求变化的键：不参与值比较
VOLATILE = {"PlaySessionId", "DateCreated", "LastActivityDate", "StartupWarned",
            "RunTimeTicks", "CurrentPositionTicks", "Etag", "LastModified"}
# 预期因配置不同而不同的键：只记 VALUE
CONFIG_KEYS = {"Id", "ServerId", "ServerName", "LocalAddress", "WanAddress",
               "RemoteAddresses", "Path", "Name"}

fails: List[str] = []
values: List[str] = []
checks = 0


def shape(v: Any) -> Any:
    """把 JSON 值压成「结构指纹」：键集合 + 类型 + 数组长度。"""
    if isinstance(v, dict):
        return {k: shape(x) for k, x in sorted(v.items()) if k not in VOLATILE}
    if isinstance(v, list):
        return f"list[{len(v)}]" if not v else [shape(v[0])]
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, (int, float)):
        return "num"
    if v is None:
        return "null"
    return "str"


def diff_shape(a: Any, b: Any, path: str = "") -> List[str]:
    """返回结构差异（只报缺失/类型不符，不报值）。"""
    out: List[str] = []
    if type(a) is not type(b):
        # list[0] 与 list[0] 都是 list，视为同型；num/int 都归 num
        if shape(a) == shape(b):
            return out
        return [f"{path or 'root'}: 类型 {type(a).__name__} ≠ {type(b).__name__}"]
    if isinstance(a, dict):
        only_a = set(a) - set(b)
        only_b = set(b) - set(a)
        if only_a:
            out.append(f"{path}: 上游 sjp 有而 stashtool 缺 -> {sorted(only_a)[:8]}")
        if only_b:
            out.append(f"{path}: stashtool 多出 -> {sorted(only_b)[:8]}")
        for k in set(a) & set(b):
            out.extend(diff_shape(a[k], b[k], f"{path}.{k}" if path else k))
    elif isinstance(a, list):
        if a and b:
            out.extend(diff_shape(a[0], b[0], f"{path}[0]"))
        elif bool(a) != bool(b):
            out.append(f"{path}: 数组空/非空不一致（上游 sjp {len(a)} / stashtool {len(b)}）")
    return out


def diff_values(a: Any, b: Any, path: str = "") -> List[str]:
    """返回值差异（只取关键标量，用于人眼扫一遍）。"""
    out: List[str] = []
    if isinstance(a, dict) and isinstance(b, dict):
        for k in set(a) & set(b):
            if k in VOLATILE:
                continue
            out.extend(diff_values(a[k], b[k], f"{path}.{k}" if path else k))
    elif isinstance(a, list) and isinstance(b, list):
        for i, (x, y) in enumerate(zip(a[:2], b[:2])):
            out.extend(diff_values(x, y, f"{path}[{i}]"))
    elif isinstance(a, (str, int, float, bool)) and isinstance(b, (str, int, float, bool)):
        if a != b:
            tail = path.split(".")[-1]
            if tail not in CONFIG_KEYS:
                out.append(f"{path}: {a!r} ≠ {b!r}")
    return out


# ---------------------------------------------------------------- 用例矩阵
# 用 {sid} 占位第一个 scene id，运行时替换
CASES: List[Tuple[str, str, Dict[str, Any] | None, dict] | Tuple[str, str, Dict[str, Any] | None]] = [
    ("GET", "/emby/System/Info/Public", None),
    ("GET", "/emby/System/Info", None),
    ("GET", "/emby/Users/Public", None),
    ("GET", "/emby/Users/Me", None),
    ("GET", "/emby/Users/Query", None),
    ("GET", "/emby/Users/{uid}", None),
    ("GET", "/emby/Users/{uid}/Policy", None),
    ("GET", "/emby/UserViews", None),
    ("GET", "/emby/Users/{uid}/Items/Root", None),
    ("GET", "/emby/Users/{uid}/Views", None),
    # 列表：每个磁贴
    ("GET", "/emby/Users/{uid}/Items?ParentId={scenes}&Limit=3", None),
    ("GET", "/emby/Users/{uid}/Items?ParentId={performers}&Limit=3", None),
    ("GET", "/emby/Users/{uid}/Items?ParentId={studios}&Limit=3", None),
    ("GET", "/emby/Users/{uid}/Items?ParentId={groups}&Limit=3", None),
    ("GET", "/emby/Users/{uid}/Items?ParentId={taggroups}&Limit=3", None),
    ("GET", "/emby/Items?ParentId={scenes}&Limit=3", None),
    # 详情
    ("GET", "/emby/Items/{sid}", None),
    ("GET", "/emby/Users/{uid}/Items/{sid}", None),
    # 演员详情：上游 sjp 用结构化字段拼 Overview（性别/生日/国籍/三围/从业年份/总时长），
    # 直接回落 Stash details 会是一份空壳，客户端的演员页 About 面板整块空白。
    ("GET", "/emby/Items/{pid}", None),
    # 演员页「出演的视频」：网页端/Swiftfin 用 PersonIds 过滤（不是 ParentId），
    # 漏了会按整库场景返回，演员页里全是别人的片。
    ("GET", "/emby/Users/{uid}/Items?PersonIds={pid}&Recursive=true&Limit=5", None),
    # 面板端点（M1 的核心）
    ("GET", "/emby/Years", None),
    ("GET", "/emby/Tags", None),
    ("GET", "/emby/Genres", None),
    ("GET", "/emby/Persons", None),
    ("GET", "/emby/Studios", None),
    ("GET", "/emby/Items/Filters", None),
    ("GET", "/emby/Items/Filters2", None),
    ("GET", "/emby/Items/Counts", None),
    ("GET", "/emby/Search/Hints?SearchTerm=a&Limit=3", None),
    # 播放
    ("POST", "/emby/Items/{sid}/PlaybackInfo", {}),
    ("GET", "/emby/Items/{sid}/ThumbnailSet", None),
    ("GET", "/emby/Items/{sid}/Images", None),
    # 背景图第 2 槽是 Stash 动画 WebP（详情页动态背景）；2026-12 前这里错发静态截图
    ("GET", "/emby/Items/{sid}/Images/Backdrop/1", None),
    ("GET", "/emby/MediaSegments/{sid}", None),
    # 空壳/杂项（客户端探测）
    ("GET", "/emby/QuickConnect/Enabled", None),
    ("GET", "/emby/Shows/NextUp", None),
    ("GET", "/emby/System/Configuration/Encoding", None),
    ("GET", "/emby/System/Ping", None),
    ("GET", "/emby/Sessions", None),
    ("GET", "/emby/Devices", None),
    ("GET", "/emby/Plugins", None),
    ("GET", "/emby/DisplayPreferences/home", None),
    ("GET", "/emby/Branding/Configuration", None),
    ("GET", "/emby/System/Configuration", None),
    ("GET", "/emby/Localization/Options", None),
    # 功能模块（M3）
    ("GET", "/emby/web/ConfigurationPages", None),
    # 注入脚本改走 CustomCssJS 通道；AVDB 插件的 Client/Config|Script 已不再提供，
    # 所以这里不再有 AvdbMagicTools/Client/Config 用例（上游 sjp 有、本仓库故意没有）。
    # 网页端直通（品牌化只改 title 与一个 <link>，字节数量级一致）
    ("GET", "/emby/web", None),
    ("GET", "/emby/web/index.html", None),
    ("GET", "/emby/web/manifest.json", None),
    # Emby 4.10 网页端首页链路（缺任一条 → 首页只剩「重试」）
    ("GET", "/emby/Users/{uid}/HomeSections", None),
    ("GET", "/emby/Users/{uid}/Sections/smalllibrarytiles/Items", None),
    ("GET", "/emby/Users/{uid}/Sections/resume/Items", None),
    ("GET", "/emby/Users/{uid}/Items/Resume", None),
    ("GET", "/emby/Users/{uid}/Items/Latest", None),
    ("GET", "/emby/Users/{uid}/FavoriteItems", None),
    # 形状敏感的杂项空壳（上游 sjp 是数组/专用对象，退回 paged 对象网页端会崩）
    ("GET", "/emby/Users/{uid}/GroupingOptions", None),
    ("GET", "/emby/ScheduledTasks", None),
    ("GET", "/emby/System/Endpoint", None),
    ("GET", "/emby/System/Info/Storage", None),
    ("GET", "/emby/System/Ext/ServerDomains", None),
    ("GET", "/emby/Items/{sid}/SpecialFeatures", None),
    ("GET", "/emby/Items/{sid}/Ancestors", None),
    ("GET", "/emby/Items/{sid}/ThemeMedia", None),
    ("GET", "/emby/Videos/{sid}/AdditionalParts", None),
    ("GET", "/emby/UserImage", None),
    ("GET", "/emby/Items/{sid}/LocalTrailers", None),
    ("GET", "/emby/UserSettings/{sid}", None),
    # 相关推荐（相似内容 / InstantMix / 首页推荐轨）
    # Similar / InstantMix 的首条是「按分数或随机」选的，两边可能落在不同场景上，
    # 场景字段本身随元数据缺失而增删（People/Studios/LastPlayedDate）——首条深比会假红，
    # 所以标 shallow：只比顶层键（Items/TotalRecordCount/StartIndex）。
    ("GET", "/emby/Items/{sid}/Similar?Limit=3", None, {"shallow": True}),
    ("GET", "/emby/Items/{pid}/Similar", None),
    ("GET", "/emby/Items/{sid}/InstantMix?Limit=3", None, {"shallow": True}),
    ("GET", "/emby/Items/Suggestions?Limit=3", None),
]


def fetch(c: httpx.Client, base: str, method: str, path: str, body, token: str):
    headers = {"X-Emby-Token": token}
    url = base.rstrip("/") + path
    if method == "GET":
        return c.get(url, headers=headers)
    return c.post(url, headers=headers, json=body if body is not None else {})


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--a", default="http://sjp.local:8078", help="基准（sjp 生产）")
    ap.add_argument("--b", default="http://127.0.0.1:18096", help="对照（stashtool）")
    ap.add_argument("--token", required=True, help="基准（上游 sjp）的 ACCESS_TOKEN")
    ap.add_argument("--token-b", default="", help="对照（stashtool）的 ACCESS_TOKEN，默认同 --token")
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()

    global checks
    c = httpx.Client(timeout=30.0, follow_redirects=False)
    token_b = args.token_b or args.token

    # 两边的「库 id」/「用户 id」/「首个 scene id」都从各自服务取：
    # sjp 与 stashtool 的实例前缀可能不同，不能硬编码。
    def probe(base, token):
        h = {"X-Emby-Token": token}
        me = c.get(f"{base}/emby/Users/Me", headers=h).json()
        views = (c.get(f"{base}/emby/UserViews", headers=h).json().get("Items") or [])
        def by_name(part):
            for it in views:
                if part in (it.get("Name") or ""):
                    return it["Id"]
            return ""
        out = {"uid": me.get("Id", ""),
               "scenes": by_name("场景"), "performers": by_name("演员"),
               "studios": by_name("厂") or by_name("工作室"),
               "groups": by_name("合集"), "taggroups": ""}
        # 标签库：上游 sjp 还留着 tag-* 磁贴，stashtool 已并入自定义库（clib-*）
        out["taggroups"] = next(
            (it["Id"] for it in views if it["Id"].startswith("tag-")
             or it["Id"].startswith("clib-")), "")
        r = c.get(f"{base}/emby/Users/{out['uid']}/Items",
                  params={"ParentId": out["scenes"], "Limit": 1}, headers=h)
        try:
            out["sid"] = (r.json().get("Items") or [{}])[0].get("Id", "")
        except Exception:
            out["sid"] = ""
        # 容器型 Similar 需要一个真实演员 id（库根 id 在两边都回空页，比不出东西）
        try:
            persons = c.get(f"{base}/emby/Persons", params={"Limit": 50}, headers=h).json()
            out["pid_list"] = [i.get("Id", "") for i in (persons.get("Items") or [])
                               if i.get("Id")]
        except Exception:
            out["pid_list"] = []
        return out

    ids_a = probe(args.a, args.token)
    ids_b = probe(args.b, token_b)
    # 演员探针取两边都有的第一个 id：公共模式隐藏了无头像演员后，两边 /Persons
    # 的首条会不同，各取各的会让 PersonIds / Similar 比到不同的人（假红）。
    shared = [p for p in ids_b.get("pid_list", []) if p in set(ids_a.get("pid_list", []))]
    pid = (shared or ids_a.get("pid_list") or [""])[0]
    ids_a["pid"] = ids_b["pid"] = pid
    sid = ids_a.get("sid", "")
    if not sid:
        print("!! 基准服务没返回 scene id，详情类用例会跳过")
    print(f"基准 {args.a}  对照 {args.b}  scene={sid or '—'}")

    import re as _re

    def render(tpl: str, ids: dict) -> str:
        def sub(m):
            return str(ids.get(m.group(1), ""))
        return _re.sub(r"\{(\w+)\}", sub, tpl)

    for case in CASES:
        method, path_t, body = case[0], case[1], case[2]
        opts = case[3] if len(case) > 3 else {}
        if "{sid}" in path_t and not sid:
            continue
        path_a = render(path_t, ids_a)
        path_b = render(path_t, ids_b)
        checks += 1
        ra = fetch(c, args.a, method, path_a, body, args.token)
        rb = fetch(c, args.b, method, path_b, body, token_b)
        tag = f"{method:4} {path_t}"

        if ra.status_code != rb.status_code:
            fails.append(f"{tag}: 状态码 {ra.status_code} ≠ {rb.status_code}")
            continue
        cta = ra.headers.get("content-type", "")
        ctb = rb.headers.get("content-type", "")
        if cta.split(";")[0] != ctb.split(";")[0]:
            fails.append(f"{tag}: Content-Type {cta} ≠ {ctb}")
            continue
        if "json" not in cta:
            # 非 JSON：只比大小量级
            la, lb = len(ra.content), len(rb.content)
            if la and lb and (la > lb * 4 or lb > la * 4):
                values.append(f"{tag}: 字节数 {la} vs {lb}")
            print(f"  ok   {tag}  [{cta.split(';')[0]} {la}B/{lb}B]")
            continue
        try:
            ja, jb = ra.json(), rb.json()
        except Exception:
            fails.append(f"{tag}: 响应不是合法 JSON")
            continue

        if opts.get("shallow"):
            # 只认顶层键集（首条内容随机/按分数变化，深比会假红）
            if not isinstance(ja, dict) or not isinstance(jb, dict):
                fails.append(f"{tag}: 顶层不是对象")
            elif set(ja) != set(jb):
                fails.append(f"{tag}: 顶层键 {sorted(ja)} ≠ {sorted(jb)}")
        else:
            d = diff_shape(ja, jb)
            if d:
                fails.append(f"{tag}: 结构不符\n      " + "\n      ".join(d[:6]))
        print(f"  ok   {tag}" if not any(line.startswith(tag) for line in fails) else f"  !!  {tag}")
        v = diff_values(ja, jb)
        if v:
            values.append(f"{tag}: " + " | ".join(v[:5]))
            if args.verbose:
                print("       value:", " | ".join(v[:5]))

    print(f"\n== {checks - len(fails)}/{checks} 结构一致")
    if values:
        print(f"-- 值差异 {len(values)} 处（多为配置不同，需人眼确认）")
        for line in values[:20]:
            print("   · " + line)
    if fails:
        print(f"\n-- 结构不符 {len(fails)} 处")
        for line in fails:
            print("   ! " + line)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
