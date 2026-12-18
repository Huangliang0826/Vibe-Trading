/** 投资计划的分析与建议:全部是纯函数,输入计划文档和今天的日期,输出数字和建议。
 *
 *  建议是规则算出来的,不是模型生成的:每条都引用具体数字,并且最多给出一个
 *  可执行的动作(加入行动清单)。改了持仓或参数,建议会跟着重算。
 */

import {
  addDays,
  addMonths,
  daysBetween,
  newId,
  SLEEVES,
  type Holding,
  type PlanAction,
  type PlanDoc,
  type PlanSettings,
  type Range,
  type SleeveKey,
} from "./model";

export function toCny(h: Pick<Holding, "currency" | "value">, s: PlanSettings): number {
  return h.currency === "CNY" ? h.value : h.value * (s.fx[h.currency] ?? 0);
}

/** 一项持仓拆到四个大类上的人民币金额。 */
export function exposures(h: Holding, s: PlanSettings): Record<SleeveKey, number> {
  const out: Record<SleeveKey, number> = { reserve: 0, bond: 0, cn_equity: 0, global_equity: 0 };
  const v = toCny(h, s);
  const eq = h.region === "global" ? "global_equity" : "cn_equity";
  if (h.kind === "cash") out.reserve = v;
  else if (h.kind === "bond") out.bond = v;
  else if (h.kind === "equity") out[eq] = v;
  else {
    const share = Math.min(1, Math.max(0, h.equityShare ?? 0.5));
    out[eq] = v * share;
    out.bond = v * (1 - share);
  }
  return out;
}

export interface SleeveStat {
  key: SleeveKey;
  label: string;
  amount: number;
  pct: number;
  target: Range;
  /** 低于下限为负,高于上限为正,区间内为 0(人民币) */
  offRange: number;
}

export interface Group {
  key: string;
  amount: number;
  pct: number;
  count: number;
}

export interface Summary {
  total: number;
  sleeves: SleeveStat[];
  platforms: Group[];
  themes: Group[];
  /** 单只股票按方向合并 */
  singles: Group[];
  singleTotal: number;
  reserveYears: number;
  withdrawalNow: number;
  fiNumber: number;
  fiGap: number;
  stress: { loss: number; lossPct: number; after: number; withdrawalAfter: number };
}

function group(items: { key: string; amount: number }[], total: number): Group[] {
  const map = new Map<string, Group>();
  for (const { key, amount } of items) {
    const g = map.get(key) ?? { key, amount: 0, pct: 0, count: 0 };
    g.amount += amount;
    g.count += 1;
    map.set(key, g);
  }
  return [...map.values()]
    .map((g) => ({ ...g, pct: total > 0 ? g.amount / total : 0 }))
    .sort((a, b) => b.amount - a.amount);
}

export function summarize(plan: PlanDoc): Summary {
  const s = plan.settings;
  const rows = plan.holdings.map((h) => ({ h, cny: toCny(h, s), exp: exposures(h, s) }));
  const total = rows.reduce((t, r) => t + r.cny, 0);

  const sleeves = SLEEVES.map(({ key, label }) => {
    const amount = rows.reduce((t, r) => t + r.exp[key], 0);
    const target = s.targets[key];
    const pct = total > 0 ? amount / total : 0;
    const offRange = pct > target.max ? amount - target.max * total : pct < target.min ? amount - target.min * total : 0;
    return { key, label, amount, pct, target, offRange };
  });

  const singlesRows = rows.filter((r) => r.h.single && r.h.kind === "equity");
  const singles = group(singlesRows.map((r) => ({ key: r.h.theme || r.h.name, amount: r.cny })), total);
  const singleTotal = singlesRows.reduce((t, r) => t + r.cny, 0);

  // 压力测试:单只股票按 single 跌幅,其余股票按地区,债券按 bond,现金不跌。
  let loss = 0;
  for (const r of rows) {
    const eq = r.exp.cn_equity + r.exp.global_equity;
    const eqShock = r.h.single ? s.shocks.single : r.h.region === "global" ? s.shocks.global_equity : s.shocks.cn_equity;
    loss += -eq * eqShock - r.exp.bond * s.shocks.bond;
  }
  const after = total - loss;

  const reserve = sleeves.find((x) => x.key === "reserve")!.amount;
  const fiNumber = s.withdrawalRate > 0 ? s.annualExpense / s.withdrawalRate : 0;

  return {
    total,
    sleeves,
    platforms: group(rows.map((r) => ({ key: r.h.platform || "未分类", amount: r.cny })), total),
    themes: group(rows.map((r) => ({ key: r.h.theme || r.h.name, amount: r.cny })), total),
    singles,
    singleTotal,
    reserveYears: s.annualExpense > 0 ? reserve / s.annualExpense : 0,
    withdrawalNow: total > 0 ? s.annualExpense / total : 0,
    fiNumber,
    fiGap: fiNumber - total,
    stress: {
      loss,
      lossPct: total > 0 ? loss / total : 0,
      after,
      withdrawalAfter: after > 0 ? s.annualExpense / after : Infinity,
    },
  };
}

// ── 建议 ────────────────────────────────────────────────────────────────────

export type Level = "high" | "medium" | "info";

export interface Suggestion {
  /** 稳定 id:同一条建议重算后 id 不变,用来判断是否已加入行动清单 */
  id: string;
  level: Level;
  title: string;
  detail: string;
  /** 一键生成的分批行动 */
  batch?: { title: string; total: number; months: number };
}

const wan = (n: number) => `${(n / 10_000).toFixed(n >= 1_000_000 ? 0 : 1)} 万`;
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

export function suggestions(plan: PlanDoc, today: string, sum: Summary = summarize(plan)): Suggestion[] {
  const s = plan.settings;
  const out: Suggestion[] = [];
  if (sum.total <= 0) return out;
  const months = Math.max(1, Math.round(s.batchMonths));

  // 过期的行动最先说
  const overdue = plan.actions.filter((a) => a.status === "todo" && a.due < today);
  if (overdue.length)
    out.push({
      id: "overdue-actions",
      level: "high",
      title: `${overdue.length} 项行动已经过期`,
      detail: `最早的一项是「${overdue.sort((a, b) => a.due.localeCompare(b.due))[0].title}」。做完、跳过或改期,别让清单失效。`,
    });

  // 大类偏离
  for (const sl of sum.sleeves) {
    if (sl.offRange > 0) {
      const extra =
        sl.key === "cn_equity"
          ? "减仓时先卖 C 类份额,顺便省掉每年的销售服务费。判断标准只看:如果今天手上是现金,还会买这么多吗?"
          : sl.key === "reserve"
            ? "多出的现金可以转入债券或全球股票。"
            : "";
      out.push({
        id: `over-${sl.key}`,
        level: sl.key === "reserve" ? "medium" : "high",
        title: `${sl.label}占 ${pct(sl.pct)},高于上限 ${pct(sl.target.max)}`,
        detail: `需要减约 ${wan(sl.offRange)},分 ${months} 个月做完,每月约 ${wan(sl.offRange / months)}。${extra}`,
        batch: sl.key === "reserve" ? undefined : { title: `减持${sl.label}`, total: sl.offRange, months },
      });
    } else if (sl.offRange < 0) {
      const need = -sl.offRange;
      const fromNew = s.monthlyInvest * months;
      out.push({
        id: `under-${sl.key}`,
        level: sl.key === "reserve" ? "high" : "medium",
        title: `${sl.label}占 ${pct(sl.pct)},低于下限 ${pct(sl.target.min)}`,
        detail:
          `需要补约 ${wan(need)}。` +
          (fromNew > 0 ? `${months} 个月的新增投入约 ${wan(fromNew)},不够的部分来自超配类别的减仓。` : ""),
        batch: { title: `买入${sl.label}`, total: need, months },
      });
    }
  }

  // 生活费桶的年数
  const reserveNeed = s.reserveYears * s.annualExpense;
  const reserve = sum.sleeves.find((x) => x.key === "reserve")!.amount;
  if (reserve < reserveNeed)
    out.push({
      id: "reserve-years",
      level: "high",
      title: `生活费桶只够 ${sum.reserveYears.toFixed(1)} 年,目标 ${s.reserveYears} 年`,
      detail: `还差约 ${wan(reserveNeed - reserve)}。这部分钱放货基、短债或逆回购,不碰股票。`,
    });

  // 单只股票
  for (const g of sum.singles) {
    if (g.pct > s.singleStockMax)
      out.push({
        id: `single-${g.key}`,
        level: "medium",
        title: `${g.key}占 ${pct(g.pct)},超过单只股票上限 ${pct(s.singleStockMax)}`,
        detail:
          `超出约 ${wan(g.amount - s.singleStockMax * sum.total)}` +
          (g.count > 1 ? `,分散在 ${g.count} 个账户里,建议合并管理` : "") +
          "。只问一个问题:今天会用现金买这么多吗?",
        batch: { title: `减持${g.key}`, total: g.amount - s.singleStockMax * sum.total, months: Math.min(months, 6) },
      });
  }

  // 压力测试
  if (sum.stress.lossPct > s.maxDrawdown)
    out.push({
      id: "stress-limit",
      level: "high",
      title: `压力测试下亏损 ${pct(sum.stress.lossPct)},超过你能承受的 ${pct(s.maxDrawdown)}`,
      detail: `一次大跌约亏 ${wan(sum.stress.loss)}。先降最集中的那一类。`,
    });
  else if (sum.stress.withdrawalAfter > s.withdrawalRate * 1.5)
    out.push({
      id: "stress-fi",
      level: "medium",
      title: `一次大跌会让提取率从 ${pct(sum.withdrawalNow)} 升到 ${pct(sum.stress.withdrawalAfter)}`,
      detail: `压力测试约亏 ${wan(sum.stress.loss)}(${pct(sum.stress.lossPct)}),还在承受范围内,但财务自由会推迟。离目标越近,越该降波动。`,
    });

  // 财务自由进度
  out.push({
    id: "fi-progress",
    level: "info",
    title:
      sum.fiGap > 0
        ? `离财务自由线还差 ${wan(sum.fiGap)}`
        : `已超过财务自由线 ${wan(-sum.fiGap)}`,
    detail: `按 ${pct(s.withdrawalRate)} 提取率,年开支 ${wan(s.annualExpense)} 需要 ${wan(sum.fiNumber)};当前提取率 ${pct(sum.withdrawalNow)}。`,
  });

  // 到期提醒
  for (const h of plan.holdings) {
    if (!h.maturity) continue;
    const d = daysBetween(today, h.maturity);
    if (d <= 30)
      out.push({
        id: `maturity-${h.id}-${h.maturity}`,
        level: d < 0 ? "high" : "medium",
        title: d < 0 ? `${h.name}已于 ${h.maturity} 到期` : `${h.name}将在 ${d} 天后到期(${h.maturity})`,
        detail: "到期资金按目标配置去向:先补生活费桶,再补低于下限的类别。",
      });
  }

  // 市值过期
  const stale = plan.holdings.filter((h) => !h.updatedAt || daysBetween(h.updatedAt, today) > 30);
  if (stale.length)
    out.push({
      id: "stale-values",
      level: "medium",
      title: `${stale.length} 项持仓的市值超过 30 天没更新`,
      detail: "建议和数字都依赖市值,先到「持仓」更新一遍。",
    });

  // C 类份额
  const cClass = plan.holdings.filter((h) => /C$/i.test(h.name.trim()) && toCny(h, s) / sum.total >= 0.01);
  if (cClass.length) {
    const amt = cClass.reduce((t, h) => t + toCny(h, s), 0);
    out.push({
      id: "c-class",
      level: "info",
      title: `${cClass.length} 只 C 类基金合计 ${wan(amt)}`,
      detail: `C 类每年收 0.2%–0.4% 的销售服务费,约 ${wan(amt * 0.002)}–${wan(amt * 0.004)} 一年。长期持有选 A 类更便宜;要减仓时先卖 C 类。`,
    });
  }

  // 零散持仓
  for (const t of sum.themes) {
    const items = plan.holdings.filter((h) => (h.theme || h.name) === t.key);
    if (items.length >= 3 && items.every((h) => toCny(h, s) / sum.total < 0.01))
      out.push({
        id: `fragment-${t.key}`,
        level: "info",
        title: `${t.key}分散在 ${items.length} 只产品里`,
        detail: `合计 ${wan(t.amount)},每只都不到总资产的 1%。合并成 1–2 只费率最低的,更好管理。`,
      });
  }

  const order: Record<Level, number> = { high: 0, medium: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

// ── 行动 ────────────────────────────────────────────────────────────────────

/** 把一笔金额拆成每月一次的行动,第一次在 start。 */
export function batchActions(title: string, total: number, months: number, start: string, sourceId?: string): PlanAction[] {
  const n = Math.max(1, Math.round(months));
  const each = Math.round(total / n);
  return Array.from({ length: n }, (_, i) => ({
    id: newId("a"),
    title: `${title}(${i + 1}/${n})`,
    due: addMonths(start, i),
    status: "todo" as const,
    amount: each,
    recur: "none" as const,
    sourceId,
  }));
}

const RECUR_MONTHS = { monthly: 1, quarterly: 3, yearly: 12 } as const;

/** 标记完成;周期性行动自动生成下一次。 */
export function completeAction(actions: PlanAction[], id: string, today: string, status: "done" | "skipped" = "done"): PlanAction[] {
  const a = actions.find((x) => x.id === id);
  if (!a) return actions;
  const next = actions.map((x) => (x.id === id ? { ...x, status, doneAt: today } : x));
  if (a.recur !== "none")
    next.push({ ...a, id: newId("a"), status: "todo", doneAt: undefined, due: addMonths(a.due, RECUR_MONTHS[a.recur]) });
  return next;
}

export interface ActionBuckets {
  overdue: PlanAction[];
  thisMonth: PlanAction[];
  later: PlanAction[];
  done: PlanAction[];
}

export function bucketActions(actions: PlanAction[], today: string): ActionBuckets {
  const monthEnd = addDays(addMonths(today.slice(0, 8) + "01", 1), -1);
  const todo = actions.filter((a) => a.status === "todo").sort((a, b) => a.due.localeCompare(b.due));
  return {
    overdue: todo.filter((a) => a.due < today),
    thisMonth: todo.filter((a) => a.due >= today && a.due <= monthEnd),
    later: todo.filter((a) => a.due > monthEnd),
    done: actions
      .filter((a) => a.status !== "todo")
      .sort((a, b) => (b.doneAt ?? b.due).localeCompare(a.doneAt ?? a.due)),
  };
}
