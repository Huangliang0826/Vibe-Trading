"""交易成本:每一笔成交实际被扣掉多少。

和持有成本(:mod:`costs`)配套。持有成本从净值里按天扣,看不见;交易成本
在对账单上明明白白,却很少有人把它加总过——一年几百笔,每笔几十块,
加起来可以是一个让人意外的数。

**只统计流水里真实存在的字段。** 滑点(下单价和成交价的差)需要委托价,
导出文件里没有,所以这里不估、不编,而是在结果里直接说明这一项没覆盖——
一个漏掉了最大项却看起来完整的成本表,比没有更糟。
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

#: 换手率的年化基准。
DAYS_PER_YEAR = 365.0


@dataclass(frozen=True)
class Trade:
    date: str
    symbol: str
    name: str
    side: str
    amount: float
    fee: float
    market: str


def from_records(records) -> list[Trade]:
    """把解析器的 TradeRecord 转过来,丢掉金额为零的无效行。"""
    out = []
    for r in records:
        amount = abs(float(getattr(r, "amount", 0.0) or 0.0))
        if amount <= 0:
            continue
        out.append(Trade(
            date=str(getattr(r, "datetime", ""))[:10],
            symbol=str(getattr(r, "symbol", "")),
            name=str(getattr(r, "name", "")),
            side=str(getattr(r, "side", "")),
            amount=amount,
            fee=abs(float(getattr(r, "fee", 0.0) or 0.0)),
            market=str(getattr(r, "market", "")),
        ))
    return out


def analyse(trades: list[Trade], *, portfolio_value: float | None = None) -> dict:
    """汇总交易成本。

    ``portfolio_value`` 给了的话,把年费用换算成"每年从总资产扣掉百分之几",
    好和持有成本直接相加比较。注意这是用**今天的**总资产做分母的近似:
    期间的真实市值拿不到,所以这个数只能当量级看。
    """
    if not trades:
        return {"empty": True, "trades": 0}

    dates = sorted(t.date for t in trades if t.date)
    span_days = _span(dates)
    years = max(span_days / DAYS_PER_YEAR, 1 / 12)   # 不足一个月按一个月算,免得年化炸掉

    turnover = sum(t.amount for t in trades)
    fees = sum(t.fee for t in trades)

    by_market, by_year = defaultdict(lambda: {"turnover": 0.0, "fees": 0.0, "count": 0}), defaultdict(
        lambda: {"turnover": 0.0, "fees": 0.0, "count": 0})
    for t in trades:
        for bucket in (by_market[t.market or "未知"], by_year[t.date[:4] or "未知"]):
            bucket["turnover"] += t.amount
            bucket["fees"] += t.fee
            bucket["count"] += 1

    annual_fees = fees / years
    out = {
        "empty": False,
        "trades": len(trades),
        "from": dates[0] if dates else "",
        "to": dates[-1] if dates else "",
        "years": years,
        "turnover": turnover,
        "fees": fees,
        # 这是跨券商、跨市场唯一可比的数。
        "fee_rate": fees / turnover if turnover else 0.0,
        "annual_fees": annual_fees,
        "by_market": _finish(by_market, "market"),
        "by_year": _finish(by_year, "year"),
        "biggest": sorted(trades, key=lambda t: -t.fee)[:10],
        # 明确说清楚没覆盖什么,免得这张表看起来是全部成本。
        "not_covered": [
            "滑点:下单价和成交价的差。导出文件里没有委托价,算不了。",
            "汇兑点差:换汇买港股/美股时,券商在中间价上加的点。流水里看不到。",
            "持有成本:基金的管理费和托管费,从净值里扣,不在这张表里(见持有成本)。",
        ],
    }
    if portfolio_value and portfolio_value > 0:
        out["annual_drag"] = annual_fees / portfolio_value
        out["annual_turnover_ratio"] = (turnover / years) / portfolio_value
    return out


def _span(dates: list[str]) -> float:
    if len(dates) < 2:
        return 30.0
    from datetime import date

    try:
        a, b = (date.fromisoformat(dates[0]), date.fromisoformat(dates[-1]))
    except ValueError:
        return 30.0
    return max((b - a).days, 1)


def _finish(buckets: dict, key_name: str) -> list[dict]:
    rows = []
    for key, b in buckets.items():
        rows.append({key_name: key, **b,
                     "fee_rate": b["fees"] / b["turnover"] if b["turnover"] else 0.0})
    return sorted(rows, key=lambda r: -r["fees"])
