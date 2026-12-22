"""整份投资计划文档的读写(持仓 / 参数 / 行动 / 笔记)。

和同目录的 ``store.py`` 不是一回事:那个存的是单只股票的建仓契约,
一份一个文件;这里存的是资产全景,只有一份。

整份计划(持仓、参数、行动、笔记)是一个 JSON 文档,由前端整体读写。分析和
建议都在前端用纯函数算,后端只负责把文档存在本机,让手机和电脑看到同一份。

文件放在运行时目录下,权限收紧到 0600——里面是个人资产明细。
"""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path

from src.config.paths import get_runtime_root

STATE_VERSION = 1
MAX_BYTES = 2_000_000


def plan_path() -> Path:
    return get_runtime_root() / "plan" / "plan.json"


def read_doc() -> dict:
    """返回 ``{"plan": dict | None, "updated_at": str | None}``;文件缺失或损坏时 plan 为 None。"""
    try:
        data = json.loads(plan_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"plan": None, "updated_at": None}
    if not isinstance(data, dict) or not isinstance(data.get("plan"), dict):
        return {"plan": None, "updated_at": None}
    updated = data.get("updated_at")
    return {"plan": data["plan"], "updated_at": updated if isinstance(updated, str) else None}


def write_doc(plan: dict) -> dict:
    payload = {
        "version": STATE_VERSION,
        "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "plan": plan,
    }
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    if len(text.encode("utf-8")) > MAX_BYTES:
        raise ValueError("plan too large")
    path = plan_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(text, encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, path)
    return {"plan": plan, "updated_at": payload["updated_at"]}
