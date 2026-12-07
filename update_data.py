#!/usr/bin/env python3
"""从 T2 Desktop 的 collect 文件更新本项目的徽章与潘多拉数据源。

用法：
    python update_data.py
    python update_data.py --badges <equipped_badges.json> --pandora <pandora_events.json>

徽章：采集文件里已有的 code 不覆盖（本项目数据字段更全）；只追加新 code，并把
meta.updatedAt 更新为运行当天。

潘多拉：采集文件只带 event_code / event_title / expire_at，缺少 pandora.json 需要的
rarity / tier_code / created_at / rolled_value。缺失字段按以下规则推断：
  1. event_name / rarity / tier_code 优先取社区去重表与现有 pandora.json 的已知映射；
  2. 金币数额、费用、百分比、任务奖励从 event_title 中解析，按区间映射到稀有度；
     金色/紫色等边界与已有记录保持一致（金币雨 100/200/400、回收 150/250/350、
     关键输出 300/600/900、邀请 500/1500/3000）；
  3. created_at 用 expire_at 减 24 小时（潘多拉事件默认生效 24 小时）；
  4. pending / expired / 空 event_code 记录跳过，未知 event_code 也跳过并告警；
  5. 合并后按事件效果去重（与前端 dedupeEvents 同口径）：代码/名称/文本/数值相同即视为
     同一事件，稀有度与 tier_code 不参与去重，仅保留最新一条（旧记录的稀有度随之淘汰），
     时间从新到旧写回。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).parent
BADGES_FILE = ROOT / "badges.json"
PANDORA_FILE = ROOT / "pandora.json"

COLLECT_DIR = Path.home() / "AppData" / "Roaming" / "T2 Desktop" / "collect"
DEFAULT_BADGES_SRC = COLLECT_DIR / "equipped_badges.json"
DEFAULT_PANDORA_SRC = COLLECT_DIR / "pandora_events.json"

LEVEL_ORDER = {"T0": 0, "T1": 1, "T2": 2, "T3": 3}


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data) -> None:
    # 与 extract_badges.py 的输出保持一致：UTF-8、LF、末尾无多余空行。
    with path.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(data, ensure_ascii=False, indent=2))


def update_badges(src: Path) -> None:
    records = load_json(src)
    data = load_json(BADGES_FILE)
    by_id = {badge["id"]: badge for badge in data["badges"]}
    added: list[str] = []

    for record in records:
        badge = record.get("badge") or {}
        code = badge.get("code")
        if not code or code in by_id:
            continue
        # 新徽章只能从采集文件里拿到这些字段；level/rate 缺失时用缺省值，
        # 等 top/*.html 快照齐全后由 extract_badges.py 覆盖为正式数据。
        by_id[code] = {
            "id": code,
            "name": badge.get("name") or code,
            "icon": f"https://r2.2libra.com/badge/svg/{code}.svg",
            "level": "T0",
            "rate": 0,
            "condition": badge.get("acquisition_condition") or badge.get("description") or "—",
            "attrType": "描述",
            "attr": badge.get("description") or "—",
        }
        added.append(code)

    data["badges"] = sorted(
        by_id.values(),
        key=lambda badge: (LEVEL_ORDER.get(badge["level"], 9), badge["rate"], badge["id"]),
    )
    data["meta"]["badgeCount"] = len(data["badges"])
    data["meta"]["updatedAt"] = datetime.now().strftime("%Y-%m-%d")
    write_json(BADGES_FILE, data)
    print(f"徽章：{len(data['badges'])} 条，新增 {len(added)} 条 {added or ''}")


def first_int(text: str) -> int | None:
    match = re.search(r"[+-]?\d+", text)
    return int(match.group()) if match else None


def last_int(text: str) -> int | None:
    numbers = re.findall(r"\d+", text)
    return int(numbers[-1]) if numbers else None


def tier_by_amount(value: int | None, breaks: tuple[int, int, int]) -> str:
    if value is None:
        return "bronze"
    if value < breaks[0]:
        return "bronze"
    if value < breaks[1]:
        return "silver"
    if value < breaks[2]:
        return "gold"
    return "purple"


# event_code -> (event_name, rarity, tier_code, rolled_value)
# rarity/tier_code 为 None 时表示由标题里的数值动态判定。
EVENT_META: dict[str, tuple[str, str | None, str | None, int | None]] = {
    "coin_gain_flat": ("金币雨", None, None, None),
    "coin_modifier_percent": ("金币升降机", None, None, None),
    "fixed_text_cost": ("妙笔生花", None, None, None),
    "coin_lose_flat": ("金币回收计划 X", None, None, None),
    "reward_pool_gain_multiple": ("金币池！", "purple", "purple", None),
    "reward_pool_never_win": ("无缘金币池", "silver", "silver", None),
    "badge_drop_lock": ("回归起点", "bronze", "bronze", 0),
    "comment_min_length": ("多说多写", "bronze", "bronze", None),
    "comment_custom_emoji_required": ("小表情", "bronze", "bronze", None),
    "avatar_gif_animate": ("动起来！", "purple", "silver", 1),
    "avatar_shrink": ("缩小灯", "purple", "avatar_shrink_purple", None),
    "avatar_aura": ("闪闪光环", "purple", "purple", 1),
    "avatar_flip": ("颠倒了！", "gold", "gold", 1),
    "avatar_mosaic": ("模模糊糊", "gold", "bronze", 1),
    "avatar_transparent": ("透明了！", "gold", "bronze", 1),
    "avatar_dodge": ("躲开我", "gold", "avatar_dodge_gold", 1),
    "avatar_zoom": ("放大镜", "gold", "avatar_zoom_gold", 1),
    "avatar_spin": ("风车", "gold", "avatar_spin_gold", 1),
    "makeup_discount": ("缝缝补补", "silver", "silver_bonus", None),
    "single_hit_wonder": ("命中！", "bronze", "bronze", None),
    "card_declined": ("拒付", "silver", "silver_bonus", None),
    "coin_gain_reduce_percent": ("减速！", "silver", "silver_penalty", None),
    "task_post_two_replies": ("关键输出", None, None, None),
    "task_invite_register": ("招募行动", None, None, None),
    "task_collect_clown": ("小丑收集", None, None, None),
    "chaos_badge": ("混沌", "purple", "purple", None),
    "capybara_badge": ("卡皮巴拉", "purple", "purple", None),
    "hot_and_cold_badge": ("忽冷忽热", "purple", "purple", None),
}


def map_event(record: dict) -> dict | None:
    code = record.get("event_code") or ""
    title = record.get("event_title") or ""
    if not code or record.get("box_status") != "applied" or not record.get("active"):
        return None
    meta = EVENT_META.get(code)
    if not meta:
        return None

    name, rarity, tier, rolled = meta
    if code == "coin_gain_flat":
        rolled = first_int(title)
        rarity = tier = tier_by_amount(rolled, (100, 200, 400))
    elif code == "coin_modifier_percent":
        rolled = first_int(title)
        if rolled is not None:
            base = tier_by_amount(abs(rolled), (10, 20, 30))
            rarity = base
            tier = f"{base}_bonus" if rolled > 0 else f"{base}_penalty"
    elif code == "fixed_text_cost":
        rolled = first_int(title)
        rarity = tier = {1: "purple", 2: "gold", 4: "silver", 6: "bronze"}.get(rolled, "bronze")
    elif code == "coin_lose_flat":
        rolled = first_int(title)
        rarity = tier = tier_by_amount(rolled, (150, 250, 350))
    elif code == "comment_min_length":
        rolled = first_int(title)
    elif code == "makeup_discount":
        rolled = first_int(title)
    elif code == "card_declined":
        rolled = first_int(title)
    elif code == "coin_gain_reduce_percent":
        value = first_int(title)
        rolled = -abs(value) if value is not None else None
    elif code in ("task_post_two_replies", "task_invite_register", "task_collect_clown"):
        rolled = last_int(title)
        breaks = (300, 600, 900) if code == "task_post_two_replies" else (
            (500, 1500, 3000) if code == "task_invite_register" else (750, 1500, 2250)
        )
        rarity = tier = tier_by_amount(rolled, breaks)

    expire_at = record["expire_at"]
    expires = datetime.fromisoformat(expire_at.replace("Z", "+00:00"))
    created = (expires - timedelta(hours=24)).astimezone(timezone.utc)
    created_at = created.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    seed = f"{code}|{title}|{expire_at}"
    event_id = str(uuid.UUID(hashlib.md5(seed.encode("utf-8")).hexdigest(), version=3))

    return {
        "id": event_id,
        "payload": {
            "rarity": rarity,
            "tier_code": tier,
            "event_code": code,
            "event_name": name,
            "event_title": title,
            "rolled_value": rolled,
        },
        "created_at": created_at,
    }


def content_key(event: dict) -> tuple:
    """事件效果键：稀有度与 tier_code 不参与，效果相同仅稀有度不同的记录按新旧去重。"""
    payload = event["payload"]
    return (
        payload["event_code"],
        payload["event_name"],
        payload["event_title"],
        payload["rolled_value"],
    )


def update_pandora(src: Path) -> None:
    incoming = load_json(src)
    data = load_json(PANDORA_FILE)

    mapped: list[dict] = []
    unmapped: set[str] = set()
    for record in incoming:
        event = map_event(record)
        if event:
            mapped.append(event)
        elif record.get("event_code") and record.get("box_status") == "applied":
            unmapped.add(record["event_code"])

    merged = data["events"] + mapped
    merged.sort(key=lambda event: event["created_at"], reverse=True)

    seen: set[tuple] = set()
    deduped: list[dict] = []
    for event in merged:
        key = content_key(event)
        if key in seen:
            continue
        seen.add(key)
        deduped.append(event)

    old_names = {event["payload"]["event_name"] for event in data["events"]}
    new_names = {event["payload"]["event_name"] for event in deduped} - old_names
    data["events"] = deduped
    data["meta"]["eventCount"] = len(deduped)
    write_json(PANDORA_FILE, data)

    print(
        f"潘多拉：采集 {len(incoming)} 条，映射 {len(mapped)} 条，去重后 {len(deduped)} 条，"
        f"新增分组 {len(new_names)} 个"
    )
    if new_names:
        print("  新分组：", "、".join(sorted(new_names)))
    if unmapped:
        print("  未映射的 event_code：", "、".join(sorted(unmapped)))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--badges", type=Path, default=DEFAULT_BADGES_SRC)
    parser.add_argument("--pandora", type=Path, default=DEFAULT_PANDORA_SRC)
    args = parser.parse_args()

    update_badges(args.badges)
    update_pandora(args.pandora)


if __name__ == "__main__":
    main()
