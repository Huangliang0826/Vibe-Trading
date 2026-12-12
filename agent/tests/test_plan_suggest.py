"""默认值推导。

重点不在"算得对",而在**每条规则的边界**:没有历史回撤时退回什么、已经
跌得比典型还深时怎么办、样本不足时比例给不给。这些分支正是用户会撞上
而我不会手测到的地方。
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from src.plan.feasibility import find_drawdowns
from src.plan.suggest import (
    MAX_MONTHS, MAX_PRICE_PCT, MIN_MONTHS, MIN_PRICE_PCT, SIGNAL_PCT,
    drawdown_window_rate, suggest,
)


def _series(values: list[float], start: str = "2010-01-01") -> pd.Series:
    idx = pd.bdate_range(start=start, periods=len(values))
    return pd.Series(values, index=idx, dtype=float)


def _wave(cycles: int, days: int, depth: float, base: float = 100.0) -> pd.Series:
    """一段反复涨跌的行情,每个周期跌 ``depth`` 再涨回去。"""
    out: list[float] = []
    level = base
    for _ in range(cycles):
        half = days // 2
        out += list(np.linspace(level, level * (1 - depth), half))
        out += list(np.linspace(level * (1 - depth), level * 1.05, days - half))
        level *= 1.05
    return _series(out)


def test_three_tranches_always_add_up_to_a_hundred():
    # 比例是直接乘到钱上的;加不到 100 就意味着有一笔钱凭空出现或消失。
    for depth in (0.25, 0.4, 0.6):
        close = _wave(6, 400, depth)
        s = suggest(close, find_drawdowns(close), years=3, target_multiple=2)
        split = s["split"]
        assert split["calendar"] + split["price"] + split["signal"] == 100
        assert split["signal"] == SIGNAL_PCT
        assert MIN_PRICE_PCT <= split["price"] <= MAX_PRICE_PCT


def test_months_stay_inside_the_bounds_however_long_the_falls_were():
    # 一路阴跌的行情,"从高点到底部"会长达数年,不该推出一个 60 期的建仓表。
    close = _series(list(np.linspace(100, 20, 2000)))
    s = suggest(close, find_drawdowns(close), years=5, target_multiple=2)
    assert MIN_MONTHS <= s["months"]["value"] <= MAX_MONTHS


def test_a_stock_that_never_fell_falls_back_to_stated_generic_defaults():
    # 没有回撤可参照时,宁可说"按通用默认",也不要编一个看起来有依据的数。
    close = _series(list(np.linspace(100, 300, 1500)))
    s = suggest(close, find_drawdowns(close), years=3, target_multiple=2)

    assert s["months"]["value"] == 6
    assert "通用默认" in s["months"]["reason"]
    assert "通用" in s["price_below"]["reason"]
    assert s["falsifiers"] == []           # 没有"历史最深"可言
    assert s["split"]["price"] == MIN_PRICE_PCT


def test_price_trigger_is_measured_down_from_the_peak_not_from_today():
    # 从今天的价格再往下量一个典型深度,等于把同一次下跌算两遍。
    close = _series(list(np.linspace(100, 160, 600)) + list(np.linspace(160, 150, 60)))
    dds = find_drawdowns(_wave(5, 300, 0.3))     # 借一组有深度的回撤
    s = suggest(close, dds, years=3, target_multiple=2)

    latest, peak = float(close.iloc[-1]), float(close.cummax().iloc[-1])
    assert s["price_below"]["value"] < latest
    assert s["price_below"]["value"] < peak * 0.95
    assert s["price_below"]["already_deeper"] is False


def test_when_already_deeper_than_typical_the_money_is_freed_rather_than_locked():
    # 已经跌得比历史中位还深时,再设一个"等更低"的价,等于把该用的钱锁死。
    close = _series(list(np.linspace(100, 400, 800)) + list(np.linspace(400, 150, 300)))
    s = suggest(close, find_drawdowns(close), years=3, target_multiple=2)

    assert s["price_below"]["already_deeper"] is True
    assert s["price_below"]["value"] == pytest.approx(float(close.iloc[-1]), rel=1e-6)
    assert s["price_below"]["from_peak"] < -0.3
    assert "现在就可以用" in s["price_below"]["reason"]


def test_window_rate_is_none_when_history_is_shorter_than_the_horizon():
    close = _wave(2, 200, 0.3)
    assert drawdown_window_rate(close, find_drawdowns(close), years=10) is None


def test_frequent_drawdowns_fund_the_price_tranche_more_than_rare_ones():
    # 这正是这条规则存在的理由:等得到的钱才值得多放。
    frequent = _wave(12, 260, 0.35)
    rare = _series(
        list(np.linspace(100, 150, 2400))
        + list(np.linspace(150, 100, 120))
        + list(np.linspace(100, 160, 600))
    )
    a = suggest(frequent, find_drawdowns(frequent), years=3, target_multiple=2)
    b = suggest(rare, find_drawdowns(rare), years=3, target_multiple=2)
    assert a["split"]["price"] >= b["split"]["price"]


def test_take_profit_only_restates_the_users_own_target():
    # 止盈不引入新判断,它只是把用户填的倍数换成一句可执行的话。
    close = _series(list(np.linspace(100, 200, 900)))
    s = suggest(close, find_drawdowns(close), years=5, target_multiple=3)
    assert "600.00" in s["take_profit"]["text"]      # 现价 200 × 3 倍
    assert "3 倍" in s["take_profit"]["text"]


def test_every_suggestion_carries_its_own_reason():
    # 看不见出处的默认值,用户没有办法判断该不该改它——这是整个功能的前提。
    close = _wave(8, 300, 0.3)
    s = suggest(close, find_drawdowns(close), years=3, target_multiple=2)

    for key in ("months", "price_below", "split", "take_profit"):
        assert s[key]["reason"].strip(), key
    for f in s["falsifiers"]:
        assert f["text"].strip() and f["reason"].strip()
