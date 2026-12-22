"""成本账本。

这是整个项目里唯一确定的"收益",所以算错的代价是直接的:高估会让人
去动本来不用动的仓,低估会让人以为没有问题。重点盯**推断规则的边界**
和**估算与实际的区分**。
"""

from __future__ import annotations

import pytest

from src.plan.costs import (
    ADVISORY_RATE, C_CLASS_SERVICE_FEE, FOREIGN_ETF_RATE,
    holding_costs, infer_rate,
)
from src.plan.trade_costs import Trade, analyse


def _doc(holdings, fx=None):
    return {"settings": {"fx": fx or {"HKD": 0.9, "EUR": 7.2}}, "holdings": holdings}


def _h(name, value, **kw):
    return {"id": name, "name": name, "theme": name, "platform": "平台",
            "kind": "equity", "currency": "CNY", "value": value, **kw}


def test_where_you_bought_it_beats_what_it_is_called():
    # 同样叫「标普500」,境内 QDII 约 0.7%,欧洲 UCITS ETF 约 0.15%——差十倍。
    # 只看名字会把后者算贵一个数量级,所以币种必须先于名字判断。
    cn = infer_rate("某某标普500指数A", "equity", "CNY")
    eu = infer_rate("S&P500", "equity", "EUR")

    assert eu["rate"] == FOREIGN_ETF_RATE
    assert eu["category"] == "境外ETF"
    assert cn["rate"] > eu["rate"] * 3


def test_c_class_adds_the_sales_service_fee_on_top():
    a = infer_rate("某某恒生科技ETF联接A", "equity")
    c = infer_rate("某某恒生科技ETF联接C", "equity")

    assert c["c_class"] is True and a["c_class"] is False
    assert c["rate"] == pytest.approx(a["rate"] + C_CLASS_SERVICE_FEE)
    assert "销售服务费" in c["basis"]


def test_a_mixed_advisory_product_pays_two_layers():
    r = infer_rate("某某全球精选组合", "mixed")
    assert r["rate"] == ADVISORY_RATE
    assert "两层" in r["basis"]


def test_holding_a_share_directly_costs_nothing_to_hold():
    # 单只股票没有管理费。把它算进去会凭空多出一笔不存在的开销。
    doc = _doc([_h("腾讯控股", 1_000_000, single=True)])
    out = holding_costs(doc)

    assert out["annual_cost"] == 0
    assert out["rows"][0]["estimated"] is False


def test_cash_and_repo_cost_nothing():
    doc = _doc([_h("账户现金", 500_000, kind="cash"),
                _h("逆回购", 200_000, kind="cash")])
    assert holding_costs(doc)["annual_cost"] == 0


def test_a_rate_the_user_typed_stops_being_an_estimate():
    # 一个"大约 4 万"如果其实是估出来的,不该看起来像账单。
    doc = _doc([_h("某指数基金C", 1_000_000)])
    before = holding_costs(doc)
    assert before["rows"][0]["estimated"] is True
    assert before["estimated_share"] == pytest.approx(1.0)

    doc["holdings"][0]["feeRate"] = 0.002
    after = holding_costs(doc)
    assert after["rows"][0]["estimated"] is False
    assert after["annual_cost"] == pytest.approx(2_000)
    assert after["estimated_share"] == 0


def test_foreign_currency_values_convert_before_costing():
    doc = _doc([_h("某欧洲ETF", 1_000, currency="EUR")])
    out = holding_costs(doc)
    assert out["total_value"] == pytest.approx(7_200)
    assert out["annual_cost"] == pytest.approx(7_200 * FOREIGN_ETF_RATE)


def test_switching_c_to_a_reports_both_the_saving_and_what_it_costs():
    # 只说"每年省 X"是半个答案:换过去要付一次申购费,回本要时间。
    doc = _doc([_h("甲指数C", 2_000_000), _h("乙指数C", 1_000_000),
                _h("丙指数A", 1_000_000)])
    cc = holding_costs(doc)["c_class"]

    assert cc["count"] == 2
    assert cc["value"] == pytest.approx(3_000_000)
    assert cc["annual_saving"] == pytest.approx(3_000_000 * C_CLASS_SERVICE_FEE)
    assert cc["switch_cost"] > 0
    assert 0 < cc["breakeven_years"] < 1


# ── 交易成本 ─────────────────────────────────────────────────────────────────

def _t(date, amount, fee, market="china_a"):
    return Trade(date=date, symbol="X", name="某股", side="buy",
                 amount=amount, fee=fee, market=market)


def test_no_trades_says_so_instead_of_reporting_zero_cost():
    # 返回"成本 0"会被读成"没花钱",而真相是"还没导入流水"。
    assert analyse([])["empty"] is True


def test_fee_rate_is_the_one_number_comparable_across_brokers():
    out = analyse([_t("2025-01-02", 100_000, 300), _t("2026-01-02", 100_000, 100)])
    assert out["fee_rate"] == pytest.approx(400 / 200_000)
    assert out["turnover"] == pytest.approx(200_000)


def test_a_single_day_of_trades_does_not_explode_the_annualised_number():
    # 一天的流水除以一天,年化会放大 365 倍,显示出一个荒唐的数。
    out = analyse([_t("2026-03-01", 100_000, 500)])
    assert out["annual_fees"] <= 500 * 12


def test_drag_needs_a_portfolio_to_divide_by():
    trades = [_t("2025-01-01", 1_000_000, 3_000), _t("2026-01-01", 1_000_000, 3_000)]
    assert "annual_drag" not in analyse(trades)

    out = analyse(trades, portfolio_value=10_000_000)
    assert out["annual_drag"] == pytest.approx(out["annual_fees"] / 10_000_000)
    assert out["annual_turnover_ratio"] > 0


def test_the_table_states_what_it_does_not_cover():
    # 一张漏掉了最大项却看起来完整的成本表,比没有更糟。
    out = analyse([_t("2026-01-01", 100_000, 300)])
    joined = " ".join(out["not_covered"])
    assert "滑点" in joined and "汇兑" in joined and "持有成本" in joined
