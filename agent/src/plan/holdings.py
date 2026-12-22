"""真实持仓。

计划 tab 原本知道"你要投多少钱",却不知道"这是你全部身家的百分之几"。
而后面那个比例,才决定了它自己算出来的回撤你扛不扛得住——同样一次 -70%,
压上 5% 的身家是学费,压上 50% 是另一回事。

这里只记录和聚合,**不给建议**。聚合的单位是**投资方向**而不是产品:四只
不同公司的恒生科技基金在不同平台上看是四行,在风险上是同一个赌注,分开
看会把集中度看小。

数据来自 :mod:`doc_store` 里那份计划文档——和前端编辑的是同一份,不另存一套。
两套持仓一定会有一套变旧,而变旧的那套不会报错,只会悄悄给出错的数。
"""

from __future__ import annotations

from dataclasses import dataclass, field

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


# ── 从计划文档读 ─────────────────────────────────────────────────────────────

#: 混合产品(股债混合)取不到行情代理时,按股票占比折算风险敞口。
DEFAULT_EQUITY_SHARE = 0.5


def from_doc(doc: dict) -> Holdings:
    """把前端那份计划文档翻译成这里用的形状。

    只取算组合回撤需要的东西:折算成人民币的市值、投资方向、平台。
    股债混合产品只把**股票那部分**算进对应方向,剩下的归债券——
    整笔算成股票会凭空放大回撤。
    """
    settings = doc.get("settings") or {}
    fx = settings.get("fx") or {}
    out: list[Position] = []

    for h in doc.get("holdings") or []:
        currency = h.get("currency", "CNY")
        rate = 1.0 if currency == "CNY" else float(fx.get(currency) or 0.0)
        value = float(h.get("value") or 0.0) * rate
        if value <= 0:
            continue
        kind = h.get("kind", "equity")
        theme = h.get("theme") or h.get("name") or "未分类"
        platform = h.get("platform") or "未分类"
        pnl = h.get("pnl")
        pnl = float(pnl) * rate if pnl is not None else None

        if kind == "mixed":
            share = float(h.get("equityShare") or DEFAULT_EQUITY_SHARE)
            share = min(1.0, max(0.0, share))
            out.append(Position(h.get("name", ""), theme, platform, value * share,
                                pnl, "fund"))
            out.append(Position(f"{h.get('name', '')}(债券部分)", "债券基金", platform,
                                value * (1 - share), None, "bond"))
            continue

        direction = {"cash": _cash_direction(theme), "bond": "债券基金"}.get(kind, theme)
        out.append(Position(h.get("name", ""), direction, platform, value, pnl, kind))

    return Holdings(as_of=_latest_update(doc), positions=out)


def _cash_direction(theme: str) -> str:
    """现金类保留自己的方向名(现金 / 国债逆回购),它们的流动性不一样。"""
    return theme if theme in DEFENSIVE else "现金"


def _latest_update(doc: dict) -> str:
    dates = [h.get("updatedAt") for h in doc.get("holdings") or [] if h.get("updatedAt")]
    return max(dates) if dates else ""


def read_holdings() -> Holdings | None:
    """当前持仓。没有文档、或文档里没有持仓时返回 None。

    返回空持仓会让"总资产 0"看起来是真的,占比全部变成除零。
    """
    from .doc_store import read_doc

    doc = (read_doc() or {}).get("plan")
    if not isinstance(doc, dict) or not doc.get("holdings"):
        return None
    held = from_doc(doc)
    return held if held.positions else None
