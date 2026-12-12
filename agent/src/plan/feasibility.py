"""目标可达性:把"预期能赚多少"反过来问成"这个目标有多苛刻"。

**这里不出预测值。** 单只股票五年后的回报没人算得准,给出一个数字只会让它
看起来有根据。所以把问题倒过来:

* 你想要的倍数,**隐含**的年化是多少;
* 这只股票过去所有滚动 N 年窗口里,**有多少比例真的达到过**这个数;
* 路上出现过多少次大回撤,**多深、多久才回本**。

前两项回答"目标现不现实",第三项回答"路上要忍什么"。都来自真实行情,
不含任何对未来的假设。
"""

from __future__ import annotations

from dataclasses import dataclass

import pandas as pd

#: 滚动窗口至少要有这么多个,否则样本太少,比例没有意义。
MIN_WINDOWS = 12

#: 统计回撤时的起算幅度。小波动天天有,值得写进计划的是这一档。
DRAWDOWN_THRESHOLD = 0.20

TRADING_DAYS_PER_YEAR = 252


def implied_cagr(target_multiple: float, years: float) -> float:
    """要在 ``years`` 年里变成 ``target_multiple`` 倍,隐含的年化收益率。"""
    if target_multiple <= 0 or years <= 0:
        raise ValueError("目标倍数和年限都必须为正")
    return target_multiple ** (1.0 / years) - 1.0


@dataclass(frozen=True)
class Drawdown:
    """一次从高点回落到低点、再回到高点的完整过程。"""

    peak_date: str
    trough_date: str
    #: 负数,如 -0.42 表示最深跌了 42%。
    depth: float
    #: 从高点到最低点的天数。
    fall_days: int
    #: 从高点回到高点的天数;尚未回本时为 None。
    recovery_days: int | None


def find_drawdowns(close: pd.Series, threshold: float = DRAWDOWN_THRESHOLD) -> list[Drawdown]:
    """找出所有超过 ``threshold`` 的回撤。

    一次回撤从创新高开始,到重新回到那个高点结束。最后一段若还没回本,
    照样算一次,只是 ``recovery_days`` 为空——持有者正处在里面的那种。
    """
    close = close.dropna()
    if close.empty:
        return []

    out: list[Drawdown] = []
    peak_value = float(close.iloc[0])
    peak_idx = close.index[0]
    trough_value = peak_value
    trough_idx = peak_idx

    for stamp, value in close.items():
        price = float(value)
        if price >= peak_value:
            # 回到了高点:若之前跌得够深,这一段就是一次完整回撤。
            depth = trough_value / peak_value - 1.0
            if depth <= -threshold:
                out.append(Drawdown(
                    peak_date=str(peak_idx.date()), trough_date=str(trough_idx.date()),
                    depth=depth,
                    fall_days=(trough_idx - peak_idx).days,
                    recovery_days=(stamp - peak_idx).days,
                ))
            peak_value, peak_idx = price, stamp
            trough_value, trough_idx = price, stamp
        elif price < trough_value:
            trough_value, trough_idx = price, stamp

    # 收尾:还没回本的那一段也要算,它正是持有者当下的处境。
    depth = trough_value / peak_value - 1.0
    if depth <= -threshold:
        out.append(Drawdown(
            peak_date=str(peak_idx.date()), trough_date=str(trough_idx.date()),
            depth=depth, fall_days=(trough_idx - peak_idx).days, recovery_days=None,
        ))
    return out


def rolling_windows(close: pd.Series, years: float) -> list[float]:
    """所有重叠的 ``years`` 年窗口各自的年化收益率。"""
    close = close.dropna()
    span = int(round(years * TRADING_DAYS_PER_YEAR))
    if span <= 0 or len(close) <= span:
        return []
    start = close.iloc[:-span].to_numpy(dtype=float)
    end = close.iloc[span:].to_numpy(dtype=float)
    return [(e / s) ** (1.0 / years) - 1.0 for s, e in zip(start, end) if s > 0]


def _percentile(values: list[float], q: float) -> float:
    ordered = sorted(values)
    if not ordered:
        return 0.0
    pos = q * (len(ordered) - 1)
    low = int(pos)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (pos - low)


def assess(close: pd.Series, *, target_multiple: float, years: float,
           threshold: float = DRAWDOWN_THRESHOLD) -> dict:
    """目标可达性 + 路上的颠簸。全部来自真实行情,不含对未来的假设。"""
    required = implied_cagr(target_multiple, years)
    windows = rolling_windows(close, years)
    drawdowns = find_drawdowns(close, threshold)
    close = close.dropna()

    hit_rate = None
    if len(windows) >= MIN_WINDOWS:
        hit_rate = sum(1 for w in windows if w >= required) / len(windows)

    recovered = [d for d in drawdowns if d.recovery_days is not None]
    ongoing = [d for d in drawdowns if d.recovery_days is None]

    return {
        "required_cagr": required,
        "target_multiple": target_multiple,
        "years": years,
        "history": {
            "from": str(close.index[0].date()) if len(close) else None,
            "to": str(close.index[-1].date()) if len(close) else None,
            "years_available": round(len(close) / TRADING_DAYS_PER_YEAR, 1),
        },
        "windows": {
            "count": len(windows),
            # 样本太少时不给比例——十来个重叠窗口算出的百分比没有意义。
            "enough": len(windows) >= MIN_WINDOWS,
            "hit_rate": hit_rate,
            "median": _percentile(windows, 0.5) if windows else None,
            "worst": min(windows) if windows else None,
            "best": max(windows) if windows else None,
            "p25": _percentile(windows, 0.25) if windows else None,
            "p75": _percentile(windows, 0.75) if windows else None,
        },
        "drawdowns": {
            "threshold": threshold,
            "count": len(drawdowns),
            "median_depth": _percentile([d.depth for d in drawdowns], 0.5) if drawdowns else None,
            "worst_depth": min((d.depth for d in drawdowns), default=None),
            "median_recovery_days": (
                _percentile([float(d.recovery_days) for d in recovered], 0.5)
                if recovered else None
            ),
            "longest_recovery_days": max((d.recovery_days for d in recovered), default=None),
            "unrecovered": len(ongoing),
            "items": [
                {"peak_date": d.peak_date, "trough_date": d.trough_date,
                 "depth": d.depth, "fall_days": d.fall_days,
                 "recovery_days": d.recovery_days}
                for d in drawdowns
            ],
        },
    }
