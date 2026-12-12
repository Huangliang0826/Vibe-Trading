"""建仓表与触发条件——纯函数。

计划分三类资金,对应三种不同的"什么时候该买":

* **日历批**:到日子就买,不看价格。它存在的意义是保证你一定有底仓,
  不会因为等更低的价格而一股没买。
* **价格批**:跌到某个价位或估值才买。给大跌准备的钱。
* **信号批**:等基本面出现拐点才买。买得贵一些,换的是确定性。

把钱全压在第一类上,跌下去就没有子弹;全压在后两类上,涨上去就踏空。
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

TRANCHE_KINDS = ("calendar", "price", "signal")


def add_months(start: str, months: int) -> str:
    """按月推进,月末日期自动贴到该月最后一天。"""
    d = date.fromisoformat(start)
    month = d.month - 1 + months
    year = d.year + month // 12
    month = month % 12 + 1
    # 下个月的第一天减一天 = 这个月最后一天
    first_next = date(year + (month // 12), month % 12 + 1, 1)
    last_day = (first_next - timedelta(days=1)).day
    return date(year, month, min(d.day, last_day)).isoformat()


@dataclass(frozen=True)
class Instalment:
    """日历批里的一笔。``index`` 从 1 开始,方便在界面上说"第 3 笔"。"""

    index: int
    due_date: str
    amount: float


def build_calendar(total: float, months: int, start: str) -> list[Instalment]:
    """把一笔钱按月摊开。

    余数全部加到最后一笔,而不是均摊成小数——界面上出现 83333.333 这种
    数字没有意义,实际下单也用不上。
    """
    if months <= 0:
        raise ValueError("期数必须为正")
    if total <= 0:
        return []
    each = round(total / months, 2)
    out = [Instalment(i + 1, add_months(start, i), each) for i in range(months)]
    drift = round(total - each * months, 2)
    if drift and out:
        last = out[-1]
        out[-1] = Instalment(last.index, last.due_date, round(last.amount + drift, 2))
    return out


def due_instalments(instalments: list[Instalment], executed: set[int], today: str) -> list[Instalment]:
    """到期且尚未执行的。错过的日子不会消失——它会一直留在这里提醒你。"""
    return [i for i in instalments if i.due_date <= today and i.index not in executed]


@dataclass(frozen=True)
class Trigger:
    """一条触发条件。``metric`` 目前支持 price 与 pe。"""

    key: str
    kind: str
    label: str
    amount: float
    metric: str = ""
    #: 跌到或低于这个值就触发。信号批没有阈值,靠人工确认。
    below: float | None = None


def evaluate_trigger(trigger: Trigger, readings: dict[str, float | None]) -> dict:
    """判断一条触发条件现在成立没有。

    读数缺失时返回 ``unknown``,**不当作未触发**——把"没数据"和"没到"
    混为一谈,会让人以为系统在盯着,其实什么都没在看。
    """
    if trigger.below is None or not trigger.metric:
        return {"key": trigger.key, "state": "manual", "reading": None,
                "label": trigger.label, "amount": trigger.amount}
    reading = readings.get(trigger.metric)
    if reading is None:
        return {"key": trigger.key, "state": "unknown", "reading": None,
                "label": trigger.label, "amount": trigger.amount}
    met = reading <= trigger.below
    return {
        "key": trigger.key, "state": "met" if met else "waiting",
        "reading": reading, "below": trigger.below, "metric": trigger.metric,
        "label": trigger.label, "amount": trigger.amount,
        # 还差多远,比单纯的"未触发"有用得多。
        "distance_pct": (reading / trigger.below - 1.0) if trigger.below else None,
    }
