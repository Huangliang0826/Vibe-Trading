"""投资计划 API:建计划、今日指令、执行与证伪。"""

from __future__ import annotations

from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

import api_server
import src.api.plan_routes as routes
import src.plan.store as store


@pytest.fixture
def client(tmp_path: Path, monkeypatch) -> TestClient:
    monkeypatch.setattr(store, "plans_dir", lambda: tmp_path)
    # 不触网:固定一段上涨后回落的行情。
    index = pd.bdate_range("2012-01-02", periods=2600)
    # 先稳步上涨,末段深跌 35%——要跨过 20% 的回撤起算线,这段路才算走全。
    values = ([100 * 1.0006 ** i for i in range(2400)]
              + [100 * 1.0006 ** 2399 * (1 - 0.00215 * i) for i in range(200)])
    monkeypatch.setattr(routes, "_load_close", lambda s, m: pd.Series(values, index=index))
    return TestClient(api_server.app, client=("127.0.0.1", 50000))


PLAN = {
    "symbol": "0700", "market": "hk", "name": "腾讯控股",
    "total_amount": 3_000_000, "years": 5, "target_multiple": 2.0,
    "start_date": "2026-12-15",
    "thesis": "资本开支下降后估值修复",
    "tranches": [
        {"kind": "calendar", "label": "底仓", "amount": 1_200_000, "months": 12},
        {"kind": "price", "label": "跌到 300", "amount": 900_000, "metric": "price", "below": 300},
        {"kind": "signal", "label": "资本开支环比下降", "amount": 900_000},
    ],
    "falsifiers": ["资本开支仍未下降"],
    "take_profits": ["估值回到 18 倍"],
}


def _create(client: TestClient, **over) -> dict:
    body = {**PLAN, **over}
    response = client.post("/plan", json=body)
    assert response.status_code == 200, response.text
    return response.json()


# ── 可达性:给的是历史,不是预测 ──────────────────────────────────────────────

def test_feasibility_reports_the_implied_rate_not_a_forecast(client):
    data = client.post("/plan/feasibility", json={
        "symbol": "0700", "market": "hk", "target_multiple": 2.0, "years": 5.0,
    }).json()

    assert data["required_cagr"] == pytest.approx(0.1487, abs=5e-4)
    # 口径必须跟着数字一起出去,否则它很容易被当成预测读。
    assert "不是对未来的预测" in data["disclaimer"]
    assert "expected_return" not in data and "forecast" not in data


def test_feasibility_includes_the_historical_hit_rate_and_drawdowns(client):
    data = client.post("/plan/feasibility", json={
        "symbol": "0700", "market": "hk", "target_multiple": 2.0, "years": 5.0,
    }).json()

    assert 0.0 <= data["windows"]["hit_rate"] <= 1.0
    assert data["drawdowns"]["count"] >= 1
    assert data["latest_price"] > 0


# ── 建计划 ────────────────────────────────────────────────────────────────────

def test_creating_a_plan_expands_the_calendar_tranche_into_dated_instalments(client):
    plan = _create(client)

    assert len(plan["instalments"]) == 12
    assert plan["instalments"][0]["due_date"] == "2026-12-15"
    assert sum(i["amount"] for i in plan["instalments"]) == pytest.approx(1_200_000)


def test_price_and_signal_tranches_become_triggers(client):
    plan = _create(client)

    kinds = [t["kind"] for t in plan["triggers"]]
    assert kinds == ["price", "signal"]


def test_tranches_that_do_not_add_up_to_the_total_are_rejected(client):
    # 分配不齐的计划执行不下去,不如当场拦住。
    bad = {**PLAN, "tranches": [{"kind": "calendar", "label": "底仓",
                                 "amount": 1_000_000, "months": 12}]}

    assert client.post("/plan", json=bad).status_code == 400


def test_a_calendar_tranche_without_a_term_is_rejected(client):
    bad = {**PLAN, "tranches": [{"kind": "calendar", "label": "底仓", "amount": 3_000_000}]}

    assert client.post("/plan", json=bad).status_code == 400


def test_a_plan_requires_a_thesis(client):
    # 没有写下买入逻辑,就没有任何东西可以被推翻。
    bad = {**PLAN, "thesis": ""}

    assert client.post("/plan", json=bad).status_code == 422


# ── 今日指令 ──────────────────────────────────────────────────────────────────

def test_the_detail_view_carries_a_single_headline_instruction(client):
    plan = _create(client)

    data = client.get(f"/plan/{plan['id']}").json()

    assert data["today"]["headline"]["kind"] in {
        "falsified", "take_profit", "trigger_met", "instalment_due", "hold",
    }


def test_a_flagged_falsifier_outranks_any_buying_instruction(client):
    # 日历批早已到期、价格也跌破了加仓线,两条买入指令都成立。
    plan = _create(client, start_date="2020-01-01")
    before = client.get(f"/plan/{plan['id']}").json()["today"]["headline"]["kind"]
    assert before in {"instalment_due", "trigger_met"}

    client.post(f"/plan/{plan['id']}/falsifier",
                json={"key": "资本开支仍未下降", "flagged": True})

    # 逻辑已被推翻还继续加仓,是这类计划最容易犯的错。
    assert client.get(f"/plan/{plan['id']}").json()["today"]["headline"]["kind"] == "falsified"


def test_a_falsifier_outside_the_plan_is_rejected(client):
    plan = _create(client)

    response = client.post(f"/plan/{plan['id']}/falsifier",
                           json={"key": "我临时想到的", "flagged": True})

    assert response.status_code == 400


def test_executing_an_instalment_moves_the_invested_total(client):
    plan = _create(client, start_date="2020-01-01")

    client.post(f"/plan/{plan['id']}/execute", json={"index": 1, "note": "首笔"})
    data = client.get(f"/plan/{plan['id']}").json()

    assert data["invested"] == pytest.approx(100_000)
    assert data["remaining"] == pytest.approx(2_900_000)


def test_executing_the_same_instalment_twice_does_not_double_count(client):
    plan = _create(client, start_date="2020-01-01")

    client.post(f"/plan/{plan['id']}/execute", json={"index": 1})
    client.post(f"/plan/{plan['id']}/execute", json={"index": 1})

    assert client.get(f"/plan/{plan['id']}").json()["invested"] == pytest.approx(100_000)


def test_an_instalment_outside_the_plan_is_rejected(client):
    plan = _create(client)

    assert client.post(f"/plan/{plan['id']}/execute", json={"index": 99}).status_code == 400


def test_undo_takes_an_execution_back(client):
    plan = _create(client, start_date="2020-01-01")
    client.post(f"/plan/{plan['id']}/execute", json={"index": 1})

    client.post(f"/plan/{plan['id']}/undo", json={"index": 1})

    assert client.get(f"/plan/{plan['id']}").json()["invested"] == 0


# ── 存取 ──────────────────────────────────────────────────────────────────────

def test_plans_are_listed_and_can_be_deleted(client):
    plan = _create(client)

    assert [p["id"] for p in client.get("/plan").json()["items"]] == [plan["id"]]

    client.delete(f"/plan/{plan['id']}")
    assert client.get("/plan").json()["items"] == []
    assert client.get(f"/plan/{plan['id']}").status_code == 404


def test_a_plan_file_is_not_world_readable(client, tmp_path):
    plan = _create(client)

    assert (tmp_path / f"{plan['id']}.json").stat().st_mode & 0o777 == 0o600


def test_a_price_failure_is_reported_rather_than_faked(client, monkeypatch):
    # 用旧值冒充现价,会让触发判断悄悄出错。
    plan = _create(client)

    def boom(symbol, market):
        raise RuntimeError("行情源不可用")

    monkeypatch.setattr(routes, "_load_close", boom)
    data = client.get(f"/plan/{plan['id']}").json()

    assert data["price_error"] and data["readings"] == {}
    assert any(t["state"] == "unknown" for t in data["today"]["triggers"])


def test_every_endpoint_that_returns_a_plan_returns_the_same_shape(client):
    # 创建时少给一个 today,详情页就会直接崩在 plan.today.headline 上。
    created = _create(client, start_date="2020-01-01")
    pid = created["id"]

    responses = [
        created,
        client.get(f"/plan/{pid}").json(),
        client.post(f"/plan/{pid}/execute", json={"index": 1}).json(),
        client.post(f"/plan/{pid}/undo", json={"index": 1}).json(),
        client.post(f"/plan/{pid}/falsifier",
                    json={"key": "资本开支仍未下降", "flagged": True}).json(),
    ]

    for body in responses:
        assert "headline" in body.get("today", {}), body.keys()
        assert "invested" in body and "remaining" in body and "readings" in body
