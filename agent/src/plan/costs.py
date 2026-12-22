"""成本账本:你每年被扣掉多少。

这是整个项目里**唯一确定的收益**。归因闸门从来没放行过一个策略,因为超额
收益扣掉成本后基本为零;而成本本身是确定的、每年复利的、并且你完全可控。
省下 0.5%/年就是实实在在的 0.5%/年,不需要任何人判断对错。

分两块,因为它们的量级完全不同:

**持有成本**——管理费、托管费、销售服务费。按天计提,从净值里扣,你永远
看不到一笔扣款。对一个大部分钱在基金里的人,这一块通常是交易成本的几十倍。
这块**现在就能算**,只要有持仓。

**交易成本**——佣金、印花税、过户费。要有成交流水才能算,见 :mod:`trade_costs`。

费率按产品类别推断,**每条都标明依据并可以改**。推断值和实际值在界面上
分开显示:一个"大约 4 万"如果其实是估出来的,就不该看起来像账单。
"""

from __future__ import annotations

import re
from dataclasses import dataclass

#: 费率推断规则,按顺序匹配,先中者胜。
#:
#: 数字是公开的行业区间,不是某只基金招募说明书里的实际值——所以推断出来的
#: 一律标记为估算,直到用户填入真实费率。宁可显示"估算",不要显示一个
#: 看起来精确、实则编造的数。
@dataclass(frozen=True)
class FeeRule:
    pattern: str
    category: str
    #: 管理费 + 托管费(年化)
    base: float
    basis: str


FEE_RULES: tuple[FeeRule, ...] = (
    FeeRule(r"(货币|现金宝|余额宝)", "货币基金", 0.0035, "货币基金管理费约 0.25% + 托管 0.1%"),
    FeeRule(r"(纳斯达克|标普|QDII|全球|海外|美国)", "海外指数", 0.0070,
            "QDII 指数基金管理费约 0.6% + 托管 0.1%,比境内指数贵"),
    FeeRule(r"(量化增强|指数增强|增强[A-Z]?$)", "指数增强", 0.0110,
            "指数增强管理费约 1.0% + 托管 0.1%"),
    FeeRule(r"(ETF联接|指数|沪深|中证|恒生科技|创业板|上证)", "被动指数", 0.0060,
            "指数基金管理费约 0.5% + 托管 0.1%"),
    FeeRule(r"(债券|增强回报|短债|中短债)", "债券基金", 0.0045,
            "债券基金管理费约 0.35% + 托管 0.1%"),
    FeeRule(r"(混合|精选|成长|价值|优选)", "主动权益", 0.0145,
            "主动管理基金管理费约 1.2-1.5% + 托管 0.1-0.25%"),
)

#: C 类份额的销售服务费(年化)。A 类没有这项,改收一次性申购费。
C_CLASS_SERVICE_FEE = 0.0040
C_CLASS_PATTERN = re.compile(r"C\s*$|C类")

#: A 类的一次性申购费(网上常见折扣后)。用来算 C 换 A 多久能回本。
A_CLASS_SUBSCRIPTION = 0.001

#: 境外券商持有的指数 ETF(UCITS 一类)的综合费率。
#:
#: 同样叫「标普500」,在境内买是 QDII(约 0.7%),在欧洲券商买是 UCITS ETF
#: (约 0.07-0.20%)——差一个数量级。只看名字会把后者算贵十倍,所以**先看
#: 在哪买的**:非人民币计价的基金份额,按境外 ETF 处理。
FOREIGN_ETF_RATE = 0.0015

#: 投顾组合:投顾费 + 底层基金费率。
ADVISORY_RATE = 0.0090


def infer_rate(name: str, kind: str, currency: str = "CNY") -> dict:
    """推断一项持仓的年化持有成本率,并给出依据。

    现金和逆回购不收费;境外 ETF 单独一档;其余按产品名匹配类别,
    C 类再加销售服务费。
    """
    if kind == "cash":
        return {"rate": 0.0, "category": "现金", "estimated": False,
                "basis": "现金和逆回购不收基金费率", "c_class": False}

    if kind == "mixed":
        return {"rate": ADVISORY_RATE, "category": "投顾组合", "estimated": True,
                "c_class": False,
                "basis": "投顾组合收投顾费约 0.5%,底层基金再收约 0.4%,两层叠加"}

    # 币种先于名字:在哪买的,比叫什么更能决定费率。
    if currency != "CNY":
        return {"rate": FOREIGN_ETF_RATE, "category": "境外ETF", "estimated": True,
                "c_class": False,
                "basis": f"境外券商的指数 ETF(UCITS 一类)综合费率约 "
                         f"{FOREIGN_ETF_RATE * 100:.2f}%,比境内 QDII 便宜一个数量级"}

    for rule in FEE_RULES:
        if re.search(rule.pattern, name):
            is_c = bool(C_CLASS_PATTERN.search(name.strip()))
            rate = rule.base + (C_CLASS_SERVICE_FEE if is_c else 0.0)
            basis = rule.basis
            if is_c:
                basis += f";C 类另收销售服务费约 {C_CLASS_SERVICE_FEE * 100:.1f}%"
            return {"rate": rate, "category": rule.category, "estimated": True,
                    "basis": basis, "c_class": is_c}

    is_c = bool(C_CLASS_PATTERN.search(name.strip()))
    return {"rate": 0.0075 + (C_CLASS_SERVICE_FEE if is_c else 0.0),
            "category": "未分类", "estimated": True, "c_class": is_c,
            "basis": "认不出类别,按基金平均水平估;填入实际费率会更准"}


def holding_costs(doc: dict) -> dict:
    """按持仓算出每年的持有成本。

    ``feeRate`` 填了就用填的(实际值),没填就推断(估算值)。两者在结果里
    分开统计——总额里有多少是估出来的,用户必须看得见。
    """
    settings = doc.get("settings") or {}
    fx = settings.get("fx") or {}
    rows, total_value, total_cost, estimated_cost, estimated_value = [], 0.0, 0.0, 0.0, 0.0

    for h in doc.get("holdings") or []:
        currency = h.get("currency", "CNY")
        rate_fx = 1.0 if currency == "CNY" else float(fx.get(currency) or 0.0)
        value = float(h.get("value") or 0.0) * rate_fx
        if value <= 0:
            continue
        name = h.get("name") or ""
        kind = h.get("kind", "equity")

        # 单只股票没有基金费率,持有不花钱。
        if h.get("single") or kind == "cash":
            inferred = {"rate": 0.0, "category": "单只股票" if h.get("single") else "现金",
                        "estimated": False, "c_class": False,
                        "basis": "直接持有股票不收管理费" if h.get("single")
                                 else "现金和逆回购不收基金费率"}
        else:
            inferred = infer_rate(name, kind, currency)

        override = h.get("feeRate")
        actual = override is not None
        rate = float(override) if actual else inferred["rate"]
        cost = value * rate

        total_value += value
        total_cost += cost
        if not actual and rate > 0:
            estimated_cost += cost
            estimated_value += value

        rows.append({
            "id": h.get("id", ""), "name": name, "platform": h.get("platform", ""),
            "theme": h.get("theme", ""), "value": value, "rate": rate, "cost": cost,
            "category": inferred["category"], "basis": inferred["basis"],
            "c_class": inferred["c_class"],
            # 用户填过就不是估算了——界面要把这两种分开显示。
            "estimated": not actual and rate > 0,
        })

    rows.sort(key=lambda r: -r["cost"])
    by_category: dict[str, dict] = {}
    for r in rows:
        b = by_category.setdefault(r["category"], {"category": r["category"],
                                                   "value": 0.0, "cost": 0.0, "count": 0})
        b["value"] += r["value"]
        b["cost"] += r["cost"]
        b["count"] += 1

    return {
        "rows": rows,
        "by_category": sorted(by_category.values(), key=lambda b: -b["cost"]),
        "total_value": total_value,
        "annual_cost": total_cost,
        # 这个数才是重点:每年从总资产里扣掉百分之几。
        "annual_drag": total_cost / total_value if total_value else 0.0,
        "estimated_cost": estimated_cost,
        "estimated_value": estimated_value,
        "estimated_share": estimated_cost / total_cost if total_cost else 0.0,
        "c_class": c_class_saving(rows),
    }


def c_class_saving(rows: list[dict]) -> dict:
    """换成 A 类每年能省多少,以及多久回本。

    C 类免申购费、按年收销售服务费;A 类反过来。持有越久 A 越划算,
    所以这不是"C 类不好",而是"你打算拿多久"。
    """
    items = [r for r in rows if r["c_class"] and r["cost"] > 0]
    value = sum(r["value"] for r in items)
    saving = value * C_CLASS_SERVICE_FEE
    return {
        "count": len(items), "value": value, "annual_saving": saving,
        "switch_cost": value * A_CLASS_SUBSCRIPTION,
        # 一次性申购费 ÷ 每年省下的 = 多少年回本。
        "breakeven_years": (A_CLASS_SUBSCRIPTION / C_CLASS_SERVICE_FEE
                            if C_CLASS_SERVICE_FEE else None),
        "items": sorted(items, key=lambda r: -r["value"])[:8],
    }
