"""持仓聚合与组合压力测试。

重点在两件容易悄悄算错、而且错了没人看得出来的事:
按方向合并时集中度会不会被看小,以及一笔小持仓会不会毁掉整段历史。
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from src.plan.holdings import (
    Holdings, Position, by_direction, exposure, from_doc, read_holdings,
)
from src.plan.portfolio_history import MIN_TRACKED_WEIGHT, build_index, stress


def _series(values: list[float], start: str) -> pd.Series:
    return pd.Series(values, index=pd.bdate_range(start=start, periods=len(values)),
                     dtype=float)


@pytest.fixture
def home(tmp_path, monkeypatch):
    """把运行时目录指到临时路径。

    不这么做,测试会直接读写 ~/.vibe-trading 里**真实的资产明细**——
    一个写入型用例就能把它覆盖掉。按项目惯例 monkeypatch get_runtime_root。
    """
    from src.plan import doc_store

    monkeypatch.setattr(doc_store, "get_runtime_root", lambda: tmp_path)
    return tmp_path


def test_the_same_bet_held_on_four_platforms_counts_as_one():
    # 这是整个聚合存在的理由:按产品看是四行小仓位,按方向看是一个大赌注。
    h = Holdings(as_of="2026-12-17", positions=[
        Position("甲基金", "某指数", "券商", 300_000),
        Position("乙基金", "某指数", "券商", 200_000),
        Position("丙基金", "某指数", "基金平台", 100_000),
        Position("丁基金", "某指数", "基金平台", 40_000),
        Position("现金", "现金", "券商", 360_000, kind="cash"),
    ])
    groups = by_direction(h)

    assert len(groups) == 2
    top = groups[0]
    assert top["direction"] == "某指数"
    assert top["count"] == 4
    assert top["platforms"] == ["券商", "基金平台"]
    assert top["weight"] == pytest.approx(0.64)     # 640k / 1000k


def test_cash_and_bonds_are_not_counted_as_risk():
    h = Holdings(as_of="2026-12-17", positions=[
        Position("某股票基金", "某指数", "券商", 700_000),
        Position("现金", "现金", "券商", 200_000, kind="cash"),
        Position("逆回购", "国债逆回购", "券商", 100_000, kind="repo"),
    ])
    e = exposure(h)
    assert e["risky_weight"] == pytest.approx(0.7)
    assert e["defensive_weight"] == pytest.approx(0.3)


def test_missing_pnl_stays_missing_rather_than_becoming_zero():
    # 现金没有"盈亏"。把它当成 0 会让整个方向的盈亏看起来是真的。
    h = Holdings(as_of="2026-12-17", positions=[
        Position("现金", "现金", "券商", 100_000, pnl_cny=None, kind="cash"),
    ])
    assert by_direction(h)[0]["pnl"] is None


def test_a_tiny_holding_cannot_truncate_the_whole_history():
    # 真实踩到过:一笔 0.7% 的基金 2024 年才成立,把共同区间砍到两年,
    # 把该看的那次暴跌整个漏掉。小仓位应该退出跟踪,而不是拖着所有人。
    long_one = _series(list(np.linspace(100, 80, 1500)), "2018-01-01")
    newborn = _series(list(np.linspace(100, 110, 200)), "2025-01-01")

    h = Holdings(as_of="2026-12-17", positions=[
        Position("大仓位", "恒生科技", "券商", 993_000),
        Position("小新基金", "中证A500", "券商", 7_000),   # 0.7%,真实踩到的那个量级
    ])
    _, meta = build_index(h, {"3033.HK": long_one, "512050.SS": newborn})

    assert meta["from"] == "2018-01-01"
    assert [m["direction"] for m in meta["missing"]] == ["中证A500"]
    assert meta["missing"][0]["why"] == "历史比组合区间短"


def test_a_big_holding_does_get_to_set_the_window():
    # 反过来:权重够大的方向有权缩短区间,因为漏掉它结论就不成立了。
    old = _series(list(np.linspace(100, 120, 1500)), "2018-01-01")
    younger = _series(list(np.linspace(100, 90, 700)), "2022-01-01")

    h = Holdings(as_of="2026-12-17", positions=[
        Position("老的", "恒生科技", "券商", 500_000),
        Position("新的", "理想汽车", "券商", 500_000),   # 50%,远超阈值
    ])
    _, meta = build_index(h, {"3033.HK": old, "2015.HK": younger})

    assert meta["from"] == "2022-01-03"
    assert meta["missing"] == []
    assert MIN_TRACKED_WEIGHT < 0.5


def test_untracked_weight_is_treated_as_flat_not_dropped():
    # 按不波动处理会**低估**风险的反面——高估抗跌性,所以权重必须守恒,
    # 否则回撤会被按比例放大,显示出一个根本没发生过的数。
    falling = _series(list(np.linspace(100, 50, 800)), "2020-01-01")
    h = Holdings(as_of="2026-12-17", positions=[
        Position("股票", "恒生科技", "券商", 500_000),
        Position("现金", "现金", "券商", 500_000, kind="cash"),
    ])
    index, meta = build_index(h, {"3033.HK": falling})

    assert meta["tracked_weight"] == pytest.approx(0.5)
    assert meta["flat_weight"] == pytest.approx(0.5)
    # 股票腰斩,一半仓位不动 → 组合跌 25%,不是 50%。
    assert float(index.iloc[-1]) == pytest.approx(0.75, rel=1e-3)


def test_stress_reports_how_much_of_the_tolerance_a_crash_used():
    falling = _series(
        list(np.linspace(100, 60, 500)) + list(np.linspace(60, 95, 300)), "2020-01-01")
    h = Holdings(as_of="2026-12-17",
                 positions=[Position("股票", "恒生科技", "券商", 1_000_000)])
    r = stress(h, {"3033.HK": falling}, tolerance=0.5)

    assert r["worst_drawdown"] == pytest.approx(-0.4, abs=0.01)
    assert r["used_tolerance"] == pytest.approx(0.8, abs=0.02)
    assert r["drawdowns"][0]["depth"] < 0


def test_foreign_currency_is_converted_with_the_documents_own_rates():
    # 原币记账是重点:汇率变了市值跟着变,不用一笔笔手改。
    doc = {
        "settings": {"fx": {"HKD": 0.9, "EUR": 7.2}},
        "holdings": [
            {"name": "港股", "theme": "腾讯控股", "platform": "券商", "kind": "equity",
             "currency": "HKD", "value": 100_000, "pnl": -1_000, "updatedAt": "2026-12-17"},
            {"name": "欧股", "theme": "英伟达", "platform": "欧洲", "kind": "equity",
             "currency": "EUR", "value": 1_000, "updatedAt": "2026-12-16"},
        ],
    }
    h = from_doc(doc)
    assert h.total == pytest.approx(90_000 + 7_200)
    assert h.positions[0].pnl_cny == pytest.approx(-900)      # 盈亏也要换算
    assert h.as_of == "2026-12-17"                            # 取最新的那个日期


def test_a_mixed_product_only_counts_its_equity_half_as_equity():
    # 整笔算成股票会凭空放大回撤——这是股债混合产品最容易出的错。
    doc = {
        "settings": {"fx": {}},
        "holdings": [{"name": "某投顾组合", "theme": "组合投顾", "platform": "平台",
                      "kind": "mixed", "currency": "CNY", "value": 100_000,
                      "equityShare": 0.4, "updatedAt": "2026-12-17"}],
    }
    groups = {g["direction"]: g["value"] for g in by_direction(from_doc(doc))}
    assert groups["组合投顾"] == pytest.approx(40_000)
    assert groups["债券基金"] == pytest.approx(60_000)


def test_an_empty_document_reads_as_none_not_an_empty_portfolio(home):
    # 返回空持仓会让"总资产 0"看起来是真的,占比全部变成除零。
    assert read_holdings() is None
