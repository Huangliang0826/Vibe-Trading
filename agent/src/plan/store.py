"""投资计划的读写。

一个计划一个文件,放在 ``~/.vibe-trading/plans/``。计划本身是一份要长期
遵守的契约,所以**写下来之后规则不可改**:触发条件、证伪条件、止盈线一旦
定稿就只能作废重来,不能悄悄调松。能改的只有"哪几笔已经执行"。

这条限制是故意的。允许随手改规则的计划,等于没有规则——真正需要纪律的
时刻,正是最想把止损线往下挪一点的时刻。
"""

from __future__ import annotations

import json
import os
import re
from datetime import datetime
from pathlib import Path

from src.config.paths import get_runtime_root

PLAN_VERSION = 1
_SAFE_ID = re.compile(r"^[0-9a-zA-Z._-]+$")


def plans_dir() -> Path:
    return get_runtime_root() / "plans"


def _path(plan_id: str) -> Path:
    # id 直接拼进路径,必须挡住 ../ 之类的写法。
    if not _SAFE_ID.match(plan_id):
        raise ValueError(f"非法的计划编号:{plan_id}")
    return plans_dir() / f"{plan_id}.json"


def new_id(now: datetime | None = None) -> str:
    return (now or datetime.now()).strftime("%Y%m%d-%H%M%S")


def list_plans() -> list[dict]:
    """所有计划的摘要,最新的在前。"""
    try:
        files = sorted(plans_dir().glob("*.json"), reverse=True)
    except OSError:
        return []
    out = []
    for f in files:
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        out.append({
            "id": d.get("id"), "symbol": d.get("symbol"), "market": d.get("market"),
            "name": d.get("name"), "total_amount": d.get("total_amount"),
            "years": d.get("years"), "created_at": d.get("created_at"),
            "status": d.get("status", "active"),
        })
    return out


def read_plan(plan_id: str) -> dict | None:
    try:
        data = json.loads(_path(plan_id).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) and data.get("version") == PLAN_VERSION else None


def write_plan(plan: dict) -> dict:
    path = _path(plan["id"])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(plan, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return plan


def delete_plan(plan_id: str) -> None:
    try:
        _path(plan_id).unlink()
    except OSError:
        pass


# ── 纯状态转换 ────────────────────────────────────────────────────────────────

def mark_executed(plan: dict, index: int, today: str, note: str = "") -> dict:
    """记一笔已执行。同一笔重复记不会累加。"""
    done = list(plan.get("executed") or [])
    if any(int(e.get("index")) == index for e in done):
        return plan
    done.append({"index": index, "date": today, "note": note.strip()[:120]})
    return {**plan, "executed": done}


def undo_executed(plan: dict, index: int) -> dict:
    return {**plan, "executed": [e for e in (plan.get("executed") or [])
                                 if int(e.get("index")) != index]}


def flag_falsifier(plan: dict, key: str, flagged: bool, today: str, note: str = "") -> dict:
    """标记某条证伪条件是否已经出现。"""
    flags = {**(plan.get("falsifier_flags") or {})}
    if flagged:
        flags[key] = {"date": today, "note": note.strip()[:200]}
    else:
        flags.pop(key, None)
    return {**plan, "falsifier_flags": flags}


def executed_indices(plan: dict) -> set[int]:
    return {int(e.get("index")) for e in (plan.get("executed") or []) if e.get("index") is not None}
