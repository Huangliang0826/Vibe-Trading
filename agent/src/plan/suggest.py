"""从这只股票自己的历史里长出计划的默认值。

填一份计划要做八次判断:三批资金怎么分、底仓摊几个月、价格批设在哪、
信号批等什么、买入逻辑、认错条件、止盈线。其中**和价格有关的那几项,
这只股票的历史已经回答过了**,不需要人再拍一次脑袋。

这里做的就是把那些答案翻译成默认值,并且每个默认值都带上它的出处——
界面上要能看见"触发价 250,因为过去 12 次回撤的中位深度是 -28%"。
看得见出处,你才知道该不该改它。

**仍然不预测。** 每条规则都是对已发生数据的变换:中位回撤深度、从高点
跌到底部的中位天数、含大回撤的窗口占比。没有一条包含对未来的假设。
目标倍数始终由你自己填——那是你的目标,不是历史能告诉你的事。
"""

from __future__ import annotations

import math

import pandas as pd

from .feasibility import DRAWDOWN_THRESHOLD, TRADING_DAYS_PER_YEAR, Drawdown, _percentile

#: 底仓摊开的月数上下限。少于 6 期摊不平——对一份以年计的计划来说,几个月就
#: 买完等于没摊;多于 24 期又拖得太久,中间那段大部分钱都还没进场。
MIN_MONTHS, MAX_MONTHS = 6, 24

#: 信号批的固定占比。数据对这一批**完全没有发言权**——它等的是基本面拐点,
#: 要的是你对公司的判断。留两成,既不至于没有,也不至于押太多在一个
#: 需要人工确认的条件上。
SIGNAL_PCT = 20

#: 价格批占比的上下限。再低就没意义,再高则是在赌一次可能不来的大跌。
MIN_PRICE_PCT, MAX_PRICE_PCT = 10, 40


def drawdown_window_rate(close: pd.Series, drawdowns: list[Drawdown],
                         years: float) -> float | None:
    """持有 ``years`` 年,有多大比例的历史窗口里真的遇上过一次大回撤。

    这个数决定价格批该放多少钱:如果几乎每个窗口都会遇上,那笔钱大概率
    能用出去;如果只有三成窗口遇上,把钱压在那里多半是空等。

    判定方式是回撤的**最低点**落在窗口内——跌到底的那天你在场,就算你
    经历了这次回撤。
    """
    close = close.dropna()
    span = int(round(years * TRADING_DAYS_PER_YEAR))
    if span <= 0 or len(close) <= span or not drawdowns:
        return None

    troughs = sorted(pd.Timestamp(d.trough_date) for d in drawdowns)
    hits = 0
    total = len(close) - span
    for i in range(total):
        start, end = close.index[i], close.index[i + span]
        if any(start <= t <= end for t in troughs):
            hits += 1
    return hits / total if total else None


def _months_from_fall(drawdowns: list[Drawdown]) -> tuple[int, str]:
    """底仓摊几个月。

    锚在"从高点跌到底部要多久"的中位数上,并**向上取整**:要的是典型下跌
    完整落在你还在买的期间,而不是你刚买完它才开始跌——摊开的意义正在于此。
    """
    falls = [float(d.fall_days) for d in drawdowns if d.fall_days > 0]
    if not falls:
        return 6, "历史上没有可用的回撤,按通用默认摊 6 个月"
    median_days = _percentile(falls, 0.5)
    months = int(math.ceil(median_days / 30.0))
    months = max(MIN_MONTHS, min(MAX_MONTHS, months))
    return months, (
        f"过去从高点跌到底部中位 {median_days:.0f} 天(约 {median_days / 30:.1f} 个月),"
        f"摊到 {months} 个月,典型的下跌会完整落在你还在买的期间"
    )


def _price_trigger(close: pd.Series, drawdowns: list[Drawdown]) -> dict:
    """价格批的触发价。

    从**历史最高点**往下量一个典型回撤深度,而不是从今天的价格往下量——
    如果今天已经跌了 30%,再往下 28% 就是重复计算同一次下跌。
    """
    close = close.dropna()
    latest = float(close.iloc[-1])
    peak = float(close.cummax().iloc[-1])
    from_peak = latest / peak - 1.0 if peak > 0 else 0.0

    depths = [d.depth for d in drawdowns]
    if not depths:
        # 没有历史回撤可参照,就退回一个明说是"通用"的数,而不是假装有依据。
        below = round(latest * 0.85, 2)
        return {"value": below, "reason": "历史上没有超过 20% 的回撤,按通用的 -15% 取值",
                "from_peak": from_peak, "already_deeper": False}

    median_depth = _percentile(depths, 0.5)
    typical = peak * (1.0 + median_depth)
    if typical < latest:
        return {
            "value": round(typical, 2),
            "reason": (
                f"过去 {len(depths)} 次回撤的中位深度 {median_depth * 100:.0f}%,"
                f"从历史高点 {peak:.2f} 往下量就是这里"
            ),
            "from_peak": from_peak, "already_deeper": False,
        }

    # 当前已经比典型回撤还深。这时候再往下设一个"等更低"的价,等于把本该
    # 用出去的钱锁住。如实说出来,触发价放在现价。
    return {
        "value": round(latest, 2),
        "reason": (
            f"现在距历史高点已经 {from_peak * 100:.0f}%,比历史中位回撤 "
            f"{median_depth * 100:.0f}% 还深,所以这批钱现在就可以用"
        ),
        "from_peak": from_peak, "already_deeper": True,
    }


def _split(rate: float | None, years: float) -> dict:
    """三批资金的比例。

    价格批的大小跟着"这笔钱用得出去的概率"走:含大回撤的窗口占比越高,
    等到的可能性越大,放的钱就越多。信号批固定——数据管不了它。
    """
    if rate is None:
        return {"calendar": 100 - MIN_PRICE_PCT - SIGNAL_PCT, "price": MIN_PRICE_PCT,
                "signal": SIGNAL_PCT,
                "reason": "历史不足以判断回撤有多常见,价格批先按最小比例放"}

    raw = rate * MAX_PRICE_PCT
    price = int(max(MIN_PRICE_PCT, min(MAX_PRICE_PCT, round(raw / 5) * 5)))
    return {
        "calendar": 100 - price - SIGNAL_PCT, "price": price, "signal": SIGNAL_PCT,
        "reason": (
            f"历史上 {rate * 100:.0f}% 的 {years:g} 年窗口里都遇上过一次大回撤,"
            f"所以价格批放 {price}%;信号批固定 {SIGNAL_PCT}%,数据对它没有发言权"
        ),
    }


def _deepest_falsifier(close: pd.Series, drawdowns: list[Drawdown]) -> dict | None:
    """一条不需要任何行业知识的认错条件:跌得比历史上任何一次都深。

    它不替代"你为什么买"推出来的那些条件,只是补上一条纯机械的底线。
    """
    if not drawdowns:
        return None
    worst = min(d.depth for d in drawdowns)
    peak = float(close.dropna().cummax().iloc[-1])
    level = peak * (1.0 + worst)
    return {
        "text": f"跌破 {level:.2f}(比历史最深回撤 {worst * 100:.0f}% 还深)",
        "reason": "比历史上任何一次都深,通常说明问题不在周期,而在公司本身",
    }


def suggest(close: pd.Series, drawdowns: list[Drawdown], *, years: float,
            target_multiple: float, threshold: float = DRAWDOWN_THRESHOLD) -> dict:
    """整套默认值,每一项都带出处。

    ``drawdowns`` 由调用方传入,免得把同一段行情再扫一遍。
    """
    close = close.dropna()
    latest = float(close.iloc[-1]) if len(close) else 0.0
    months, months_reason = _months_from_fall(drawdowns)
    rate = drawdown_window_rate(close, drawdowns, years)
    split = _split(rate, years)
    falsifier = _deepest_falsifier(close, drawdowns)

    return {
        "months": {"value": months, "reason": months_reason},
        "price_below": _price_trigger(close, drawdowns),
        "split": split,
        "drawdown_window_rate": rate,
        "threshold": threshold,
        # 止盈只是把你自己填的目标换成一句可执行的规则,没有加入任何新判断。
        "take_profit": {
            "text": (
                f"涨到 {latest * target_multiple:.2f}(你定的 {target_multiple:g} 倍)"
                f"之后,每再涨 20% 卖出 10%"
            ),
            "reason": "把你自己定的目标写成可执行的卖出动作,到点分批兑现,不赌最高点",
        },
        "falsifiers": [falsifier] if falsifier else [],
    }
