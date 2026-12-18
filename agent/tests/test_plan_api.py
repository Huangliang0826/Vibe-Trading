"""投资计划 API:整份文档的读写。"""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import api_server
import src.plan.store as store


@pytest.fixture
def client(tmp_path: Path, monkeypatch) -> TestClient:
    monkeypatch.setattr(store, "plan_path", lambda: tmp_path / "plan" / "plan.json")
    return TestClient(api_server.app, client=("127.0.0.1", 50000))


def test_empty_plan_reads_as_null(client):
    assert client.get("/plan/state").json() == {"plan": None, "updated_at": None}


def test_plan_round_trips(client, tmp_path):
    doc = {"version": 1, "holdings": [{"id": "h1", "name": "示例", "value": 100}], "actions": []}
    saved = client.put("/plan/state", json={"plan": doc}).json()

    assert saved["plan"] == doc and saved["updated_at"]
    assert client.get("/plan/state").json()["plan"] == doc
    assert (tmp_path / "plan" / "plan.json").stat().st_mode & 0o777 == 0o600


def test_corrupt_file_reads_as_null(client, tmp_path):
    path = tmp_path / "plan" / "plan.json"
    path.parent.mkdir(parents=True)
    path.write_text("{not json", encoding="utf-8")

    assert client.get("/plan/state").json()["plan"] is None


def test_plan_must_be_an_object(client):
    assert client.put("/plan/state", json={"plan": [1, 2]}).status_code == 422


def test_oversized_plan_is_refused(client, monkeypatch):
    monkeypatch.setattr(store, "MAX_BYTES", 100)
    assert client.put("/plan/state", json={"plan": {"x": "y" * 200}}).status_code == 413
