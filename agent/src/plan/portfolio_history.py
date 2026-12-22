"""按当前权重,还原这个组合在历史上经历过什么。

**这不是预测,也不是你的真实收益曲线。** 它回答的是一个很具体的问题:
"如果过去一直按我今天这个配比持有,最深的一次要承受多少、多久才回本。"

为什么值得算:单看"恒生科技 -73%"吓人,但它只占一部分仓位;单看"总资产
跌了多少"又看不出是谁拖的。把今天的权重套到真实行情上,得到的是一个能
和"我最多能承受亏多少"直接比较的数——而那是用户自己定过的线。

两个必须说清楚的局限,界面上也要写:
1. 用的是**今天**的权重,不是你当年真实的仓位,所以它不是你的历史账单;
2. 区间受最短的那个标的限制(理想汽车 2021 年才上市),拿不到更早的共同历史。
"""

from __future__ import annotations

import pandas as pd

from .feasibility import find_drawdowns
from .holdings import DIRECTION_PROXY, Holdings, by_direction


#: 决定回看区间时,只听权重大于这个数的方向。
#:
#: 否则一笔 0.7% 的持仓(比如 2024 年才成立的基金)会把整段共同历史砍到两年,
#: 把真正该看的那次暴跌整个漏掉——为了一个几乎不影响结果的仓位,丢掉全部证据。
#: 小仓位不是被忽略,而是按不波动处理,并在界面上如实列出来。
MIN_TRACKED_WEIGHT = 0.02


def _normalize(frames: dict[str, pd.Series]) -> pd.DataFrame:
    """对齐到共同交易日。不同市场假期不同,只取都开市的那些天。"""
    return pd.DataFrame(frames).dropna(how="any")


def _window_start(candidates: dict[str, tuple[pd.Series, float]]) -> pd.Timestamp | None:
    """区间起点由**权重够大的那些方向**决定,小仓位无权缩短它。"""
    heavy = [s.dropna() for s, w in candidates.values()
             if w >= MIN_TRACKED_WEIGHT and not s.dropna().empty]
    if not heavy:
        return None
    return max(s.index[0] for s in heavy)


def build_index(holdings: Holdings, closes: dict[str, pd.Series]) -> tuple[pd.Series, dict]:
    """把各方向的行情按当前权重合成一条组合净值。

    防御类(现金、债券、逆回购)按**不波动**处理:它们确实会动,但幅度和
    股票不在一个量级,把它们当成常数,算出来的回撤是偏保守的那一侧——
    宁可高估风险,不要低估。
    """
    groups = by_direction(holdings)
    usable, missing, defensive_w = {}, [], 0.0

    for g in groups:
        if g["defensive"]:
            defensive_w += g["weight"]
            continue
        series = closes.get(g["proxy"]) if g["proxy"] else None
        if series is None or series.empty:
            # 取不到行情的,保守起见也按不波动处理,并如实列出来。
            missing.append({"direction": g["direction"], "weight": g["weight"]})
            defensive_w += g["weight"]
            continue
        usable[g["direction"]] = (series, g["weight"])

    if not usable:
        raise ValueError("没有任何一个方向能取到行情,无法合成组合")

    # 起点定下来之后,历史不够长的小仓位退出跟踪,而不是把大家一起截短。
    start = _window_start(usable)
    if start is not None:
        for name in list(usable):
            series, weight = usable[name]
            series = series.dropna()
            if series.empty or series.index[0] > start:
                missing.append({"direction": name, "weight": weight,
                                "why": "历史比组合区间短"})
                defensive_w += weight
                del usable[name]
            else:
                usable[name] = (series[series.index >= start], weight)

    if not usable:
        raise ValueError("没有足够长的共同历史")

    frame = _normalize({k: v[0] for k, v in usable.items()})
    if frame.empty:
        raise ValueError("各标的没有共同的交易日")

    # 以区间首日为 1,按权重加权;防御部分记为常数 1。
    normed = frame / frame.iloc[0]
    weighted = sum(normed[k] * w for k, (_, w) in usable.items())
    index = weighted + defensive_w

    return index, {
        "from": str(frame.index[0].date()),
        "to": str(frame.index[-1].date()),
        "days": len(frame),
        "tracked_weight": sum(w for _, w in usable.values()),
        "flat_weight": defensive_w,
        "missing": missing,
        "components": sorted(
            ({"direction": k, "weight": w, "proxy": DIRECTION_PROXY.get(k, "")}
             for k, (_, w) in usable.items()),
            key=lambda c: -c["weight"],
        ),
    }


def stress(holdings: Holdings, closes: dict[str, pd.Series],
           tolerance: float | None = None) -> dict:
    """组合层面的历史回撤,以及它和"我最多能承受亏多少"的关系。"""
    index, meta = build_index(holdings, closes)
    dds = find_drawdowns(index, threshold=0.10)
    worst = min((d.depth for d in dds), default=0.0)
    current = float(index.iloc[-1] / index.cummax().iloc[-1] - 1.0)

    # 每个方向自己最深的一次,用来看是谁贡献了组合的回撤。
    per_direction = []
    for c in meta["components"]:
        s = closes.get(c["proxy"])
        if s is None or s.empty:
            continue
        own = min((d.depth for d in find_drawdowns(s, threshold=0.10)), default=0.0)
        per_direction.append({
            **c, "own_worst": own,
            # 这个方向最深的时候,单它一项把总资产拖下去多少。
            "contribution": own * c["weight"],
        })
    per_direction.sort(key=lambda d: d["contribution"])

    out = {
        "window": meta,
        "worst_drawdown": worst,
        "current_drawdown": current,
        "drawdowns": [
            {"peak_date": d.peak_date, "trough_date": d.trough_date, "depth": d.depth,
             "recovery_days": d.recovery_days}
            for d in sorted(dds, key=lambda x: x.depth)[:5]
        ],
        "per_direction": per_direction,
        "tolerance": tolerance,
        "disclaimer": (
            "按你当前的权重套在真实行情上算出来的,不是你的历史账单(当年仓位不同),"
            "更不是对未来的预测。区间受最短的那个标的限制。"
        ),
    }
    if tolerance is not None and tolerance > 0:
        # 把历史最深的一次,换算成"用掉了你那条线的百分之多少"。
        out["used_tolerance"] = abs(worst) / tolerance
    return out
