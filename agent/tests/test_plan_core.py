"""投资计划:可达性、建仓表、每日指令。"""

import pandas as pd
import pytest

from src.plan.feasibility import (
    MIN_WINDOWS, assess, find_drawdowns, implied_cagr, rolling_windows,
)
from src.plan.schedule import (
    Trigger, add_months, build_calendar, due_instalments, evaluate_trigger,
)
from src.plan.today import build_today


def _series(values, start="2020-01-01"):
    return pd.Series(values, index=pd.bdate_range(start, periods=len(values)))


# ── 可达性:只回答"目标有多苛刻",不预测 ──────────────────────────────────────

def test_implied_cagr_inverts_the_target():
    # 五年翻倍 ≈ 年化 14.87%
    assert implied_cagr(2.0, 5.0) == pytest.approx(0.1487, abs=5e-4)
    assert implied_cagr(1.0, 5.0) == pytest.approx(0.0)


def test_implied_cagr_rejects_nonsense_input():
    with pytest.raises(ValueError):
        implied_cagr(0, 5)
    with pytest.raises(ValueError):
        implied_cagr(2, 0)


def test_hit_rate_counts_windows_that_actually_reached_the_target():
    # 稳定上涨:每个窗口都达标。
    close = _series([100 * 1.0008 ** i for i in range(900)])

    result = assess(close, target_multiple=1.1, years=1.0)

    assert result["windows"]["hit_rate"] == 1.0
    assert result["windows"]["enough"] is True


def test_a_target_the_history_never_met_reports_zero():
    close = _series([100.0] * 900)

    assert assess(close, target_multiple=2.0, years=1.0)["windows"]["hit_rate"] == 0.0


def test_too_few_windows_reports_no_hit_rate_rather_than_a_misleading_one():
    # 十来个重叠窗口算出的百分比没有意义,宁可不给。
    close = _series([100.0] * 260)

    result = assess(close, target_multiple=2.0, years=1.0)

    assert result["windows"]["count"] < MIN_WINDOWS
    assert result["windows"]["enough"] is False and result["windows"]["hit_rate"] is None


def test_rolling_windows_is_empty_when_history_is_shorter_than_the_window():
    assert rolling_windows(_series([100.0] * 50), 5.0) == []


# ── 回撤 ──────────────────────────────────────────────────────────────────────

def test_a_completed_drawdown_records_its_depth_and_recovery():
    close = _series([100, 90, 70, 80, 100, 105])

    (d,) = find_drawdowns(close, threshold=0.2)

    assert d.depth == pytest.approx(-0.30)
    assert d.recovery_days is not None


def test_a_drawdown_still_underwater_is_reported_with_no_recovery():
    # 持有者当下正处在里面的那一段,最不该被漏掉。
    close = _series([100, 90, 60])

    (d,) = find_drawdowns(close, threshold=0.2)

    assert d.depth == pytest.approx(-0.40) and d.recovery_days is None


def test_shallow_dips_are_not_counted():
    close = _series([100, 95, 92, 100, 103])

    assert find_drawdowns(close, threshold=0.2) == []


def test_assess_separates_recovered_from_ongoing_drawdowns():
    close = _series([100, 70, 100, 105, 60])

    stats = assess(close, target_multiple=2.0, years=1.0)["drawdowns"]

    assert stats["count"] == 2 and stats["unrecovered"] == 1
    assert stats["median_recovery_days"] is not None


# ── 建仓表 ────────────────────────────────────────────────────────────────────

def test_a_calendar_tranche_splits_into_dated_instalments():
    out = build_calendar(120_000, 12, "2026-12-15")

    assert len(out) == 12
    assert out[0].due_date == "2026-12-15" and out[1].due_date == "2027-01-15"
    assert sum(i.amount for i in out) == pytest.approx(120_000)


def test_rounding_drift_lands_on_the_last_instalment():
    # 均摊成 83333.333 这种数字在界面上和下单时都没有意义。
    out = build_calendar(100_000, 3, "2026-12-15")

    assert sum(i.amount for i in out) == pytest.approx(100_000)
    assert out[0].amount == out[1].amount


def test_month_end_dates_clamp_to_the_shorter_month():
    assert add_months("2026-01-31", 1) == "2026-02-28"
    assert add_months("2026-12-31", 2) == "2027-02-28"


def test_a_missed_instalment_keeps_showing_up():
    # 错过的日子不会消失,否则计划就成了"做到哪算哪"。
    out = build_calendar(120_000, 12, "2026-12-15")

    due = due_instalments(out, executed={1}, today="2027-02-20")

    assert [i.index for i in due] == [2, 3]


# ── 触发条件 ──────────────────────────────────────────────────────────────────

def test_a_price_trigger_fires_at_or_below_its_level():
    trigger = Trigger("t", "price", "跌到 300", 900_000, metric="price", below=300)

    assert evaluate_trigger(trigger, {"price": 299})["state"] == "met"
    assert evaluate_trigger(trigger, {"price": 300})["state"] == "met"
    assert evaluate_trigger(trigger, {"price": 301})["state"] == "waiting"


def test_a_waiting_trigger_says_how_far_away_it_is():
    trigger = Trigger("t", "price", "跌到 300", 900_000, metric="price", below=300)

    assert evaluate_trigger(trigger, {"price": 400})["distance_pct"] == pytest.approx(1 / 3, abs=1e-3)


def test_a_missing_reading_is_unknown_not_untriggered():
    # 把"没数据"说成"没到",会让人以为系统在盯着,其实什么都没看。
    trigger = Trigger("t", "price", "跌到 300", 900_000, metric="price", below=300)

    assert evaluate_trigger(trigger, {})["state"] == "unknown"


def test_a_signal_tranche_without_a_threshold_waits_for_a_human():
    trigger = Trigger("t", "signal", "资本开支环比下降", 900_000)

    assert evaluate_trigger(trigger, {"price": 1})["state"] == "manual"


# ── 今日指令 ──────────────────────────────────────────────────────────────────

def _today(**over):
    args = {
        "today": "2027-02-20",
        "instalments": build_calendar(120_000, 12, "2026-12-15"),
        "executed": {1, 2},
        "triggers": [Trigger("t", "price", "跌到 300", 900_000, metric="price", below=300)],
        "readings": {"price": 412.0},
        "flagged_falsifiers": [],
        "take_profit_hit": [],
    }
    args.update(over)
    return build_today(**args)


def test_an_instalment_that_is_due_becomes_the_headline():
    assert _today()["headline"]["kind"] == "instalment_due"


def test_a_met_trigger_outranks_a_due_instalment():
    assert _today(readings={"price": 280.0})["headline"]["kind"] == "trigger_met"


def test_a_falsifier_outranks_everything_that_would_buy_more():
    # 逻辑已经被推翻还继续加仓,是这类计划最容易犯的错。
    result = _today(readings={"price": 280.0}, flagged_falsifiers=["资本开支指引再次上调"])

    assert result["headline"]["kind"] == "falsified"


def test_take_profit_outranks_buying_but_not_falsification():
    assert _today(take_profit_hit=["估值回到 18 倍"])["headline"]["kind"] == "take_profit"
    assert _today(take_profit_hit=["x"], flagged_falsifiers=["y"])["headline"]["kind"] == "falsified"


def test_nothing_to_do_is_a_real_answer():
    result = _today(executed={1, 2, 3}, readings={"price": 412.0})

    assert result["headline"]["kind"] == "hold"
    assert "持有就是执行计划" in result["headline"]["detail"]


def test_missing_readings_are_surfaced_rather_than_hidden():
    result = _today(readings={})

    assert result["stale_metrics"] == ["跌到 300"]
