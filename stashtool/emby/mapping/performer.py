"""演员详情（等价 sjp `endpoints/items.py::_fetch_performer_packet` + performer 详情分支）。

Stash 的演员基本没有手写简介，上游 sjp 用结构化字段（性别/生日/国籍/三围/从业年份/
库内作品数/总时长）拼一段可读的 Overview，网页端与 Yamby 的演员页 About 面板才不
会空白。演员属性值也在这里翻成中文，未知值原样透传。

条目形状必须与上游 sjp 逐字段一致：Person + IsFolder + ImageTags/ImageBlurHashes +
BackdropImageTags + ChildCount/RecursiveItemCount + UserData + ProviderIds +
ExternalUrls + PremiereDate/ProductionYear，再套一层 `compat.enrich_item_detail`
补客户端会用到的通用键（Taglines/LockedFields/DisplayPreferencesId…）。
"""
from __future__ import annotations

import datetime as _dt
from typing import Any, Dict, List, Optional

from ..util import performer_stats
from ..util.sort import sort_name_for
from .scene import build_external_urls

# 演员属性值的中文对照（本库抽样：2026-08，未知值透传原文）。
_FAKE_TITS_ZH = {"Natural": "天然", "Na": "未标注", "Fake": "假体"}
_ETHNICITY_ZH = {
    "Asian": "亚洲", "Caucasian": "白种", "Latin": "拉丁", "Black": "黑人",
    "Mixed": "混血", "Middle Eastern": "中东",
}
_HAIR_COLOR_ZH = {
    "Black": "黑色", "Brunette": "深棕", "Blonde": "金色", "Red": "红色",
    "Bald": "光头", "Auburn": "红棕", "Various": "多变", "Grey": "灰色",
    "Other": "其他",
}
_EYE_COLOR_ZH = {
    "Brown": "棕色", "Blue": "蓝色", "Hazel": "榛色", "Green": "绿色",
    "Grey": "灰色",
}
# ISO 3166-1 alpha-2（本库出现过的 73 个，5466 位演员，2026-08）。
_COUNTRY_ZH = {
    "JP": "日本", "US": "美国", "RU": "俄罗斯", "CZ": "捷克", "CO": "哥伦比亚",
    "GB": "英国", "FR": "法国", "BR": "巴西", "HU": "匈牙利", "IT": "意大利",
    "ES": "西班牙", "UA": "乌克兰", "CA": "加拿大", "DE": "德国", "VE": "委内瑞拉",
    "RO": "罗马尼亚", "BE": "比利时", "LV": "拉脱维亚", "BY": "白俄罗斯",
    "PL": "波兰", "NL": "荷兰", "PR": "波多黎各", "AT": "奥地利", "SK": "斯洛伐克",
    "AU": "澳大利亚", "NG": "尼日利亚", "AR": "阿根廷", "TH": "泰国", "CH": "瑞士",
    "DO": "多米尼加", "CM": "喀麦隆", "CU": "古巴", "FI": "芬兰", "BG": "保加利亚",
    "EE": "爱沙尼亚", "RS": "塞尔维亚", "IL": "以色列", "PT": "葡萄牙", "SE": "瑞典",
    "MD": "摩尔多瓦", "IE": "爱尔兰", "HR": "克罗地亚", "MX": "墨西哥", "GH": "加纳",
    "CN": "中国", "DZ": "阿尔及利亚", "UY": "乌拉圭", "TW": "台湾", "LT": "立陶宛",
    "TR": "土耳其", "CG": "刚果（布）", "NZ": "新西兰", "BA": "波黑", "ZA": "南非",
    "SN": "塞内加尔", "AO": "安哥拉", "CL": "智利", "GR": "希腊", "VN": "越南",
    "DK": "丹麦", "HK": "香港", "GQ": "赤道几内亚", "NO": "挪威", "TG": "多哥",
    "PA": "巴拿马", "HT": "海地", "BJ": "贝宁", "AM": "亚美尼亚", "SL": "塞拉利昂",
    "PE": "秘鲁", "ZM": "赞比亚", "KE": "肯尼亚", "MA": "摩洛哥",
}

_GENDER_ZH = {
    "female": "女演员",
    "male": "男演员",
    "transgender_female": "跨性别女演员",
    "transgender_male": "跨性别男演员",
    "intersex": "双性演员",
    "non_binary": "非二元性别演员",
}


def _zh_value(value, table: Dict[str, str]) -> Optional[str]:
    """按对照表翻译一个属性值；未知值原样返回。"""
    if not value:
        return None
    return table.get(value.strip(), value.strip())


def _normalize_birthdate(bd) -> str:
    """Stash 允许不完整生日（'2008' / '2008-06'），补成 YYYY-MM-DD 再算年龄。"""
    if not bd:
        return bd
    bd = str(bd).strip()
    if len(bd) == 4 and bd.isdigit():
        return f"{bd}-01-01"
    if len(bd) == 7 and bd[:4].isdigit() and bd[4] == "-":
        return f"{bd}-01"
    return bd


def _performer_id_of(item_id: str) -> str:
    """兼容 performer-302 / person-302 / person-performer-302 三种写法。"""
    if item_id.startswith("person-performer-"):
        return item_id.replace("person-performer-", "", 1)
    if item_id.startswith("performer-"):
        return item_id.replace("performer-", "", 1)
    return item_id.replace("person-", "", 1)


async def fetch_performer_packet(stash, performer_id: str) -> Optional[Dict[str, Any]]:
    """取演员全量资料并按 上游 sjp 的形状整理（Overview / 评分 / 年份 / 标签 / 外链）。"""
    data = await stash.query(
        """query PerformerPacket($id: ID!) {
            findPerformer(id: $id) {
                id name disambiguation gender birthdate death_date
                ethnicity country hair_color eye_color
                height_cm weight measurements fake_tits
                career_start career_end tattoos piercings
                alias_list details rating100 favorite scene_count image_path
                url urls
                tags { id name }
                stash_ids { endpoint stash_id }
            }
        }""",
        {"id": performer_id})
    performer = data.get("findPerformer")
    if not performer:
        return None

    out: Dict[str, Any] = {}

    # ---- 结构化 Overview：一句话概况，再来几段属性
    summary_bits: List[str] = []
    gender = (performer.get("gender") or "").lower()
    summary_bits.append(_GENDER_ZH.get(gender) or (
        f"演员（{gender.replace('_', ' ').capitalize()}）" if gender else "演员"))

    bd = performer.get("birthdate")
    if bd:
        try:
            today = _dt.date.today()
            birth = _dt.date.fromisoformat(_normalize_birthdate(bd))
            age = (today.year - birth.year
                   - ((today.month, today.day) < (birth.month, birth.day)))
            if performer.get("death_date"):
                summary_bits[-1] += f"，生于 {bd}"
            else:
                summary_bits[-1] += f"，生于 {bd}（{age}岁）"
        except (ValueError, TypeError):
            pass

    country = performer.get("country")
    if country:
        summary_bits.append(f"来自 {_zh_value(country, _COUNTRY_ZH)}")

    c_start = performer.get("career_start")
    c_end = performer.get("career_end")
    if c_start and c_end and c_start != c_end:
        summary_bits.append(f"活跃于 {c_start}–{c_end}")
    elif c_start:
        summary_bits.append(f"自 {c_start} 活跃")

    scene_count = int(performer.get("scene_count") or 0)
    if scene_count:
        summary_bits.append(f"库内 {scene_count} 部作品")

    # 参演作品总时长：与演员库 Runtime 排序同一数据源（1h 缓存的全量扫描）。
    total_sec = (await performer_stats.performer_runtime(stash)).get(performer_id, 0.0)
    if total_sec and total_sec > 0:
        hours = int(total_sec // 3600)
        mins = int(round(total_sec % 3600 / 60))
        if mins == 60:
            hours += 1
            mins = 0
        if hours:
            dur_text = f"{hours} 小时" + (f" {mins} 分钟" if mins else "")
        else:
            dur_text = f"{mins} 分钟"
        summary_bits.append(f"参演作品总时长 {dur_text}")

    parts: List[str] = ["，".join(summary_bits) + "。"]

    phys: List[str] = []
    if performer.get("height_cm"):
        cm = int(performer["height_cm"])
        inches = round(cm / 2.54)
        phys.append(f"身高：{cm} 厘米（{inches // 12}英尺{inches % 12}英寸）")
    if performer.get("weight"):
        phys.append(f"体重：{performer['weight']} 公斤")
    if performer.get("measurements"):
        phys.append(f"三围：{performer['measurements']}")
    if performer.get("fake_tits") and performer["fake_tits"].lower() != "na":
        # Na = 未标注，没有信息量，不占一行（用户定案）。
        phys.append(f"胸部：{_zh_value(performer['fake_tits'], _FAKE_TITS_ZH)}")
    if performer.get("ethnicity"):
        phys.append(f"族裔：{_zh_value(performer['ethnicity'], _ETHNICITY_ZH)}")
    if performer.get("hair_color"):
        phys.append(f"发色：{_zh_value(performer['hair_color'], _HAIR_COLOR_ZH)}")
    if performer.get("eye_color"):
        phys.append(f"眼色：{_zh_value(performer['eye_color'], _EYE_COLOR_ZH)}")
    if phys:
        parts.append("\n".join(phys))

    mods: List[str] = []
    if performer.get("tattoos"):
        mods.append(f"纹身：{performer['tattoos']}")
    if performer.get("piercings"):
        mods.append(f"穿刺：{performer['piercings']}")
    if mods:
        parts.append("\n".join(mods))

    aliases = [a for a in (performer.get("alias_list") or []) if a]
    if aliases:
        parts.append(f"别名：{', '.join(aliases)}")

    if performer.get("details"):
        # 有手写简介就放最前面。
        parts.insert(0, performer["details"].strip())

    out["Overview"] = "\n\n".join(parts)

    if performer.get("rating100") is not None:
        try:
            out["CommunityRating"] = round(float(performer["rating100"]) / 10.0, 1)
        except (TypeError, ValueError):
            pass

    # 生日 → PremiereDate / ProductionYear（客户端的「出生」字段）。
    if bd:
        try:
            norm = _normalize_birthdate(bd)
            out["PremiereDate"] = f"{norm}T00:00:00.0000000Z"
            out["ProductionYear"] = int(str(bd)[:4])
        except (ValueError, TypeError):
            pass
    if performer.get("death_date"):
        try:
            out["EndDate"] = f"{performer['death_date']}T00:00:00.0000000Z"
        except (ValueError, TypeError):
            pass

    tag_names = [(t.get("name") or "").strip()
                 for t in (performer.get("tags") or []) if t.get("name")]
    if tag_names:
        out["Genres"] = tag_names
        out["Tags"] = tag_names

    stash_ids = performer.get("stash_ids") or []
    if stash_ids and stash_ids[0].get("stash_id"):
        out["ProviderIds"] = {"StashDb": stash_ids[0]["stash_id"]}

    raw_urls = list(performer.get("urls") or [])
    if performer.get("url"):
        raw_urls.insert(0, performer["url"])
    out["ExternalUrls"] = build_external_urls(
        "performer", performer_id, performer.get("stash_ids"), raw_urls)

    out["_favorite"] = bool(performer.get("favorite"))
    out["_scene_count"] = scene_count
    out["_name"] = performer.get("name") or f"Performer {performer_id}"
    out["_has_image"] = bool(performer.get("image_path"))
    return out


async def performer_detail(stash, request, item_id: str, server_id: str,
                           item_type: str = "Person") -> Optional[Dict[str, Any]]:
    """演员详情条目（上游 sjp 同形）。演员不存在时返回 None，由调用方回 404。"""
    packet = await fetch_performer_packet(stash, _performer_id_of(item_id))
    if not packet:
        return None

    name = packet.pop("_name")
    scene_count = packet.pop("_scene_count")
    is_favorite = packet.pop("_favorite")
    has_image = packet.pop("_has_image")

    out: Dict[str, Any] = {
        "Name": name,
        "SortName": sort_name_for(name),
        "Id": item_id,
        "ServerId": server_id,
        "Type": item_type,
        "IsFolder": True,
        "ImageTags": {"Primary": "img"} if has_image else {},
        "ImageBlurHashes": ({"Primary": {"img": "000000"}, "Backdrop": {"img": "000000"}}
                            if has_image else {}),
        "PrimaryImageAspectRatio": 0.6667,
        # BackdropImageTags 为空时客户端演员页不会去请求背景图。
        "BackdropImageTags": ["img"] if has_image else [],
        "ChildCount": scene_count,
        "RecursiveItemCount": scene_count,
        "UserData": {
            "PlaybackPositionTicks": 0, "PlayCount": 0,
            "IsFavorite": is_favorite, "Played": False, "Key": item_id,
        },
    }
    # BoxSet 型演员（Infuse/SenPlayer）没有 CollectionType 网格渲染不出来；
    # Person 型（Swiftfin/网页端）走原生人物页，不要这个键。
    if item_type == "BoxSet":
        out["CollectionType"] = "movies"
    out.update(packet)

    from ..compat import enrich_item_detail
    return enrich_item_detail(out)
