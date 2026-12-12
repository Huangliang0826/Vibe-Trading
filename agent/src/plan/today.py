"""今天该做什么——纯函数。

这是整个功能的出口:打开应用,一句话说清楚此刻要不要动手。

优先级是刻意排的:**证伪信号排在买入指令前面**。如果买入逻辑已经被推翻,
那就不该再往里投钱,哪怕日历上今天正好该买。顺序反了,这份计划就会变成
一台只会催你加仓的机器。
"""

from __future__ import annotations

from src.plan.schedule import Instalment, Trigger, due_instalments, evaluate_trigger

#: 指令类型,按紧要程度排列。
URGENCY = ("falsified", "take_profit", "trigger_met", "instalment_due", "hold")


def build_today(
    *,
    today: str,
    instalments: list[Instalment],
    executed: set[int],
    triggers: list[Trigger],
    readings: dict[str, float | None],
    flagged_falsifiers: list[str],
    take_profit_hit: list[str],
) -> dict:
    """汇总成一条主指令加若干条附注。"""
    due = due_instalments(instalments, executed, today)
    evaluated = [evaluate_trigger(t, readings) for t in triggers]
    met = [e for e in evaluated if e["state"] == "met"]
    unknown = [e for e in evaluated if e["state"] == "unknown"]

    if flagged_falsifiers:
        headline = {
            "kind": "falsified",
            "title": "买入逻辑可能已被推翻",
            "detail": "你自己写下的证伪条件出现了。在想清楚之前不要继续加仓。",
            "items": flagged_falsifiers,
        }
    elif take_profit_hit:
        headline = {
            "kind": "take_profit",
            "title": "触及你预设的止盈条件",
            "detail": "按计划分批减仓,不必等更高的价格。",
            "items": take_profit_hit,
        }
    elif met:
        headline = {
            "kind": "trigger_met",
            "title": f"有 {len(met)} 个加仓条件成立",
            "detail": "这是你当初为下跌准备的钱,现在是用它的时候。",
            "items": [f"{e['label']} · {e['amount']:,.0f}" for e in met],
        }
    elif due:
        overdue = [i for i in due if i.due_date < today]
        headline = {
            "kind": "instalment_due",
            "title": f"今天该买第 {due[0].index} 笔",
            "detail": ("还有补课没做完,先把落下的买上。" if overdue
                       else "日历批不看价格,到日子就买。"),
            "items": [f"{i.due_date} · {i.amount:,.0f}" for i in due],
        }
    else:
        headline = {
            "kind": "hold",
            "title": "今天什么都不用做",
            "detail": "没有到期的买入,也没有条件成立。持有就是执行计划。",
            "items": [],
        }

    return {
        "today": today,
        "headline": headline,
        "due_instalments": [
            {"index": i.index, "due_date": i.due_date, "amount": i.amount,
             "overdue": i.due_date < today}
            for i in due
        ],
        "triggers": evaluated,
        # 读数缺失要显式说出来,否则人会以为系统在盯着,其实什么都没看。
        "stale_metrics": sorted({e["label"] for e in unknown}),
    }
