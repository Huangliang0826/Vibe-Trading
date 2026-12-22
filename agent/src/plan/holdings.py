"""真实持仓。

计划 tab 原本知道"你要投多少钱",却不知道"这是你全部身家的百分之几"。
而后面那个比例,才决定了它自己算出来的回撤你扛不扛得住——同样一次 -70%,
压上 5% 的身家是学费,压上 50% 是另一回事。

这里只记录和聚合,**不给建议**。聚合的单位是**投资方向**而不是产品:四只
不同公司的恒生科技基金在不同平台上看是四行,在风险上是同一个赌注,分开
看会把集中度看小。
"""

from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field
from pathlib import Path

#: 每个投资方向用哪个标的来还原历史。指数代码(000300.SS 之类)在行情源上
#: 取不到,所以用实际交易的 ETF 代理——它正是你买的那类东西。
#: 没有代理的(现金、债券、逆回购)留空,它们不该被当成股票去算回撤。
DIRECTION_PROXY: dict[str, str] = {
    "恒生科技": "3033.HK",
    "理想汽车": "2015.HK",
    "腾讯控股": "0700.HK",
    "沪深300": "510300.SS",
    "中证1000": "512100.SS",
    "中证A500": "512050.SS",
    "纳斯达克": "^NDX",
    "标普500": "^GSPC",
    "英伟达": "NVDA",
    "Vanguard全球": "VWCE.DE",
}

#: 不随股市波动的那几类。单列出来,免得把它们算进"风险敞口"。
DEFENSIVE = {"现金", "国债逆回购", "债券基金"}


@dataclass
class Position:
    """一行持仓。``direction`` 是风险上的归类,可以和产品名完全不同。"""

    name: str
    direction: str
    platform: str
    value_cny: float
    #: 持有盈亏(人民币)。各平台口径不一,取不到就留空,别硬凑。
    pnl_cny: float | None = None
    kind: str = "fund"          # fund | stock | cash | bond | repo | advisory
    symbol: str = ""
    market: str = ""


@dataclass
class Holdings:
    as_of: str
    positions: list[Position] = field(default_factory=list)
    #: 其他口径的数字,用于核对,不参与计算。
    note: str = ""

    @property
    def total(self) -> float:
        return sum(p.value_cny for p in self.positions)


def by_direction(h: Holdings) -> list[dict]:
    """按投资方向合并。这是看集中度唯一正确的单位。"""
    total = h.total or 1.0
    bucket: dict[str, dict] = {}
    for p in h.positions:
        b = bucket.setdefault(p.direction, {
            "direction": p.direction, "value": 0.0, "pnl": 0.0,
            "has_pnl": False, "platforms": set(), "count": 0,
            "proxy": DIRECTION_PROXY.get(p.direction, ""),
            "defensive": p.direction in DEFENSIVE,
        })
        b["value"] += p.value_cny
        b["count"] += 1
        b["platforms"].add(p.platform)
        if p.pnl_cny is not None:
            b["pnl"] += p.pnl_cny
            b["has_pnl"] = True

    out = []
    for b in bucket.values():
        out.append({
            **b,
            "platforms": sorted(b["platforms"]),
            "weight": b["value"] / total,
            "pnl": b["pnl"] if b["has_pnl"] else None,
        })
    return sorted(out, key=lambda b: -b["value"])


def exposure(h: Holdings) -> dict:
    """风险敞口:多少钱在会大幅波动的东西上,多少在不会的上面。"""
    groups = by_direction(h)
    risky = sum(g["value"] for g in groups if not g["defensive"])
    defensive = sum(g["value"] for g in groups if g["defensive"])
    total = h.total or 1.0
    return {
        "total": h.total,
        "risky": risky, "risky_weight": risky / total,
        "defensive": defensive, "defensive_weight": defensive / total,
        "largest": groups[0] if groups else None,
        # 前三大方向的合计。持仓再多,决定结果的通常就是这几项。
        "top3_weight": sum(g["weight"] for g in groups[:3]),
    }


# ── 存储 ─────────────────────────────────────────────────────────────────────

def _path() -> Path:
    root = Path(os.environ.get("VIBE_TRADING_HOME", Path.home() / ".vibe-trading"))
    return root / "holdings.json"


def read_holdings() -> Holdings | None:
    p = _path()
    if not p.exists():
        return None
    raw = json.loads(p.read_text("utf-8"))
    return Holdings(
        as_of=raw.get("as_of", ""), note=raw.get("note", ""),
        positions=[Position(**d) for d in raw.get("positions", [])],
    )


def write_holdings(h: Holdings) -> Holdings:
    p = _path()
    p.parent.mkdir(parents=True, exist_ok=True)
    payload = {"as_of": h.as_of, "note": h.note,
               "positions": [asdict(x) for x in h.positions]}
    p.write_text(json.dumps(payload, ensure_ascii=False, indent=2), "utf-8")
    # 这是全部身家的清单,权限收紧到只有本人可读。
    p.chmod(0o600)
    return h
