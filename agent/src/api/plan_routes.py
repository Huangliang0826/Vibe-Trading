"""投资计划路由:整份计划文档的读和写。"""

from __future__ import annotations

from typing import Any, Awaitable, Callable

from fastapi import APIRouter, Depends, FastAPI, HTTPException
from pydantic import BaseModel

from src.plan import store

AuthDep = Callable[..., Awaitable[Any] | Any]


class PlanBody(BaseModel):
    plan: dict[str, Any]


class PlanResponse(BaseModel):
    plan: dict[str, Any] | None
    updated_at: str | None


def register_plan_routes(app: FastAPI, *, require_auth: AuthDep) -> None:
    router = APIRouter(prefix="/plan", tags=["plan"], dependencies=[Depends(require_auth)])

    @router.get("/state", response_model=PlanResponse)
    def get_plan() -> dict:
        return store.read_plan()

    @router.put("/state", response_model=PlanResponse)
    def put_plan(body: PlanBody) -> dict:
        try:
            return store.write_plan(body.plan)
        except ValueError as exc:
            raise HTTPException(status_code=413, detail="计划文档过大") from exc

    app.include_router(router)
