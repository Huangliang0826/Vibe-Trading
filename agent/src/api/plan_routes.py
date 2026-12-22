"""投资计划路由:可达性分析、建仓计划、每日指令。

**这里不产出收益预测。** ``/plan/feasibility`` 回答的是"你的目标隐含多少
年化、这只股票历史上有多少比例的窗口达到过、路上要忍多深多久的回撤"。
全部来自真实行情,没有任何对未来的假设。界面上也照这个口径措辞。
"""

from __future__ import annotations

import asyncio
import logging
import tempfile
from datetime import date
from pathlib import Path
from typing import Any, Awaitable, Callable

from fastapi import APIRouter, Depends, FastAPI, File, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field

from src.plan.feasibility import assess, find_drawdowns
from src.plan.schedule import Instalment, Trigger, build_calendar
from src.plan import doc_store
from src.plan.costs import holding_costs
from src.plan.trade_costs import analyse as analyse_trades, from_records
from src.plan.holdings import by_direction, exposure, read_holdings
from src.plan.portfolio_history import stress
from src.plan.suggest import suggest
from src.plan.store import (
    PLAN_VERSION, delete_plan, executed_indices, flag_falsifier, list_plans,
    mark_executed, new_id, read_plan, undo_executed, write_plan,
)
from src.plan.today import build_today

logger = logging.getLogger(__name__)
AuthDep = Callable[..., Awaitable[Any] | Any]

#: 取多久的历史。滚动窗口要够多才有统计意义,所以尽量往前拿。
HISTORY_START = "2005-01-01"

#: 成交流水的大小上限。几年的明细也就几百 KB。
MAX_JOURNAL_BYTES = 10 * 1024 * 1024


def _today() -> str:
    return date.today().isoformat()


def _yahoo_code(symbol: str, market: str) -> str:
    from src.paper_trading.hstech_best import normalize_best_strategy_symbol
    return normalize_best_strategy_symbol(symbol, market)[1]


def _load_close(symbol: str, market: str):
    """取收盘价序列。网络失败直接抛,由调用方转成 502——
    悄悄返回空序列会让可达性分析变成一串 null,看起来像"没有历史"。"""
    from backtest.loaders.yfinance_loader import DataLoader

    code = _yahoo_code(symbol, market)
    raw = DataLoader().fetch([code], HISTORY_START, _today(), interval="1D")
    frame = raw.get(code)
    if frame is None or frame.empty:
        raise ValueError(f"取不到 {code} 的历史行情")
    return frame["close"]


def _load_many(codes: list[str]) -> dict:
    """一次取多个标的。取不到的直接略过——调用方会把它们按不波动处理
    并列出来,比整个请求失败有用。"""
    from backtest.loaders.yfinance_loader import DataLoader

    raw = DataLoader().fetch(codes, HISTORY_START, _today(), interval="1D")
    return {c: raw[c]["close"] for c in codes
            if raw.get(c) is not None and not raw[c].empty}


def _instalments(plan: dict) -> list[Instalment]:
    return [Instalment(int(i["index"]), i["due_date"], float(i["amount"]))
            for i in (plan.get("instalments") or [])]


def _triggers(plan: dict) -> list[Trigger]:
    return [
        Trigger(key=t["key"], kind=t["kind"], label=t["label"], amount=float(t["amount"]),
                metric=t.get("metric", ""), below=t.get("below"))
        for t in (plan.get("triggers") or [])
    ]


class PlanDocBody(BaseModel):
    plan: dict[str, Any]


class FeasibilityRequest(BaseModel):
    symbol: str = Field(..., max_length=32)
    market: str = Field("hk", max_length=8)
    target_multiple: float = Field(2.0, gt=0, le=100)
    years: float = Field(5.0, gt=0, le=40)


class TrancheSpec(BaseModel):
    """一批资金。日历批给月数,价格批给阈值,信号批只有描述。"""
    kind: str = Field(..., max_length=16)
    label: str = Field(..., max_length=80)
    amount: float = Field(..., gt=0)
    months: int | None = Field(None, ge=1, le=120)
    metric: str = Field("", max_length=16)
    below: float | None = None


class CreatePlanRequest(BaseModel):
    symbol: str = Field(..., max_length=32)
    market: str = Field("hk", max_length=8)
    name: str = Field("", max_length=64)
    total_amount: float = Field(..., gt=0)
    years: float = Field(5.0, gt=0, le=40)
    target_multiple: float = Field(2.0, gt=0, le=100)
    start_date: str = Field("", max_length=10)
    #: 你自己的买入逻辑。必填——没有它就没有能被推翻的东西。
    thesis: str = Field(..., min_length=1, max_length=2000)
    tranches: list[TrancheSpec]
    falsifiers: list[str] = Field(default_factory=list)
    take_profits: list[str] = Field(default_factory=list)


class ExecuteRequest(BaseModel):
    index: int = Field(..., ge=1)
    note: str = Field("", max_length=120)


class FlagRequest(BaseModel):
    key: str = Field(..., max_length=80)
    flagged: bool = True
    note: str = Field("", max_length=200)


def register_plan_routes(app: FastAPI, *, require_auth: AuthDep) -> None:
    router = APIRouter(prefix="/plan", tags=["plan"], dependencies=[Depends(require_auth)])

    @router.post("/feasibility")
    async def feasibility(payload: FeasibilityRequest):
        """目标可达性。注意:这不是预测,是历史分布。"""
        try:
            close = await asyncio.to_thread(_load_close, payload.symbol, payload.market)
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except Exception as exc:  # noqa: BLE001 - 行情源/网络故障
            logger.warning("plan feasibility: 取行情失败 %s: %s", payload.symbol, exc)
            raise HTTPException(status_code=502, detail=f"取行情失败:{exc}") from exc

        result = assess(close, target_multiple=payload.target_multiple, years=payload.years)
        # 同一段行情顺手推出计划的默认值,省掉用户的八次判断里和价格有关的那几次。
        defaults = suggest(close, find_drawdowns(close),
                           years=payload.years, target_multiple=payload.target_multiple)
        return {
            **result,
            "suggestion": defaults,
            "symbol": payload.symbol,
            "market": payload.market,
            "latest_price": float(close.iloc[-1]),
            # 界面必须原样显示这句话,它是这份数字的全部前提。
            "disclaimer": "以上全部来自历史行情,不是对未来的预测。单只股票的未来回报无法预测。",
        }

    async def _detail(plan: dict, with_price: bool = True) -> dict:
        """详情负载。创建和读取共用,免得调用方要记住两种形状的差别——
        漏掉 today 的那一份会让详情页直接崩掉。"""
        readings: dict[str, float | None] = {}
        price_error = None
        if with_price:
            try:
                close = await asyncio.to_thread(_load_close, plan["symbol"], plan["market"])
                readings["price"] = float(close.iloc[-1])
            except Exception as exc:  # noqa: BLE001
                # 取不到就如实说,不要用旧值冒充现价。
                price_error = str(exc)

        instruction = build_today(
            today=_today(),
            instalments=_instalments(plan),
            executed=executed_indices(plan),
            triggers=_triggers(plan),
            readings=readings,
            flagged_falsifiers=[
                f for f in plan.get("falsifiers") or []
                if f in (plan.get("falsifier_flags") or {})
            ],
            take_profit_hit=[],
        )
        invested = sum(
            next((i["amount"] for i in plan["instalments"] if i["index"] == e["index"]), 0.0)
            for e in plan.get("executed") or []
        )
        # 这笔钱占全部身家多少。同样一次 -70%,压 5% 是学费,压 50% 是另一回事。
        share = None
        held = read_holdings()
        if held and held.total > 0:
            share = {"total_assets": held.total, "as_of": held.as_of,
                     "weight": plan["total_amount"] / held.total}

        return {
            **plan, "today": instruction, "readings": readings,
            "price_error": price_error, "invested": invested,
            "remaining": plan["total_amount"] - invested,
            "share_of_assets": share,
        }

    @router.get("")
    async def plans():
        return {"items": list_plans()}

    @router.post("")
    async def create(payload: CreatePlanRequest):
        allocated = sum(t.amount for t in payload.tranches)
        if abs(allocated - payload.total_amount) > 1.0:
            raise HTTPException(
                status_code=400,
                detail=f"各批金额合计 {allocated:,.0f} 与总额 {payload.total_amount:,.0f} 不符",
            )
        start = payload.start_date or _today()

        instalments: list[dict] = []
        triggers: list[dict] = []
        for n, spec in enumerate(payload.tranches):
            if spec.kind == "calendar":
                if not spec.months:
                    raise HTTPException(status_code=400, detail="日历批必须给出期数")
                instalments += [
                    {"index": i.index, "due_date": i.due_date, "amount": i.amount}
                    for i in build_calendar(spec.amount, spec.months, start)
                ]
            elif spec.kind in ("price", "signal"):
                triggers.append({
                    "key": f"t{n}", "kind": spec.kind, "label": spec.label,
                    "amount": spec.amount, "metric": spec.metric, "below": spec.below,
                })
            else:
                raise HTTPException(status_code=400, detail=f"未知的批次类型:{spec.kind}")

        plan = {
            "version": PLAN_VERSION,
            "id": new_id(),
            "symbol": payload.symbol, "market": payload.market,
            "name": payload.name or payload.symbol,
            "total_amount": payload.total_amount,
            "years": payload.years, "target_multiple": payload.target_multiple,
            "start_date": start,
            "created_at": _today(),
            "thesis": payload.thesis.strip(),
            "instalments": instalments,
            "triggers": triggers,
            "falsifiers": [f.strip() for f in payload.falsifiers if f.strip()],
            "take_profits": [t.strip() for t in payload.take_profits if t.strip()],
            "executed": [],
            "falsifier_flags": {},
            "status": "active",
        }
        return await _detail(write_plan(plan))

    def _require(plan_id: str) -> dict:
        plan = read_plan(plan_id)
        if plan is None:
            raise HTTPException(status_code=404, detail="找不到这个计划")
        return plan

    @router.get("/state")
    async def get_state():
        """整份计划文档。前端整体读写,分析和建议在前端用纯函数算。"""
        return doc_store.read_doc()

    @router.put("/state")
    async def put_state(body: PlanDocBody):
        try:
            return doc_store.write_doc(body.plan)
        except ValueError as exc:
            raise HTTPException(status_code=413, detail="计划文档过大") from exc

    @router.get("/costs")
    async def costs():
        """持有成本:每年从净值里被扣掉多少。只要有持仓就能算。"""
        doc = (doc_store.read_doc() or {}).get("plan")
        if not isinstance(doc, dict) or not doc.get("holdings"):
            raise HTTPException(status_code=404, detail="还没有录入持仓")
        return holding_costs(doc)

    @router.post("/costs/trades")
    async def trade_costs(file: UploadFile = File(...)):
        """交易成本:上传券商成交流水(csv/xlsx),算出实际付了多少佣金印花税。

        文件只在内存里过一道,算完即弃——这是成交明细,没有留在磁盘上的必要。
        """
        suffix = Path(file.filename or "").suffix.lower()
        if suffix not in {".csv", ".xlsx", ".xls"}:
            raise HTTPException(status_code=415, detail="只支持 csv / xlsx / xls")

        raw = await file.read()
        if len(raw) > MAX_JOURNAL_BYTES:
            raise HTTPException(status_code=413, detail="文件过大")

        def _run() -> dict:
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / f"journal{suffix}"
                path.write_bytes(raw)
                from src.tools.trade_journal_parsers import parse_file

                fmt, records = parse_file(path)
                doc = (doc_store.read_doc() or {}).get("plan") or {}
                total = holding_costs(doc)["total_value"] if doc.get("holdings") else None
                result = analyse_trades(from_records(records), portfolio_value=total)
                return {**result, "format": fmt}

        try:
            return await asyncio.to_thread(_run)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"解析失败:{exc}") from exc

    @router.get("/holdings")
    async def holdings():
        """真实持仓。只记录和聚合,不给建议。"""
        held = read_holdings()
        if held is None:
            raise HTTPException(status_code=404, detail="还没有录入持仓")
        return {
            "as_of": held.as_of, "note": held.note, "total": held.total,
            "positions": [vars(p) for p in held.positions],
            "directions": by_direction(held),
            "exposure": exposure(held),
        }

    @router.get("/holdings/stress")
    async def holdings_stress(tolerance: float = Query(0.5, gt=0, le=1)):
        """按当前权重还原组合历史上经历过什么。不是预测,也不是你的历史账单。"""
        held = read_holdings()
        if held is None:
            raise HTTPException(status_code=404, detail="还没有录入持仓")

        proxies = sorted({g["proxy"] for g in by_direction(held) if g["proxy"]})
        try:
            closes = await asyncio.to_thread(_load_many, proxies)
            return await asyncio.to_thread(stress, held, closes, tolerance)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            logger.warning("holdings stress: %s", exc)
            raise HTTPException(status_code=502, detail=f"取行情失败:{exc}") from exc

    @router.get("/{plan_id}")
    async def detail(plan_id: str, with_price: bool = Query(True)):
        return await _detail(_require(plan_id), with_price)

    @router.post("/{plan_id}/execute")
    async def execute(plan_id: str, payload: ExecuteRequest):
        plan = _require(plan_id)
        if not any(int(i["index"]) == payload.index for i in plan.get("instalments") or []):
            raise HTTPException(status_code=400, detail=f"计划里没有第 {payload.index} 笔")
        return await _detail(write_plan(mark_executed(plan, payload.index, _today(), payload.note)))

    @router.post("/{plan_id}/undo")
    async def undo(plan_id: str, payload: ExecuteRequest):
        return await _detail(write_plan(undo_executed(_require(plan_id), payload.index)))

    @router.post("/{plan_id}/falsifier")
    async def falsifier(plan_id: str, payload: FlagRequest):
        plan = _require(plan_id)
        if payload.key not in (plan.get("falsifiers") or []):
            raise HTTPException(status_code=400, detail="这条证伪条件不在计划里")
        return await _detail(write_plan(flag_falsifier(plan, payload.key, payload.flagged, _today(), payload.note)))

    @router.delete("/{plan_id}")
    async def remove(plan_id: str):
        _require(plan_id)
        delete_plan(plan_id)
        return {"ok": True}

    app.include_router(router)
