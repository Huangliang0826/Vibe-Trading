import { describe, it, expect } from "vitest";
import { addMonths, emptyPlan, normalizePlan, type Holding, type PlanDoc } from "../model";
import { batchActions, bucketActions, completeAction, exposures, suggestions, summarize, toCny } from "../analysis";

const h = (o: Partial<Holding>): Holding => ({
  id: Math.random().toString(36),
  platform: "券商",
  name: "示例",
  theme: "示例",
  kind: "equity",
  region: "cn",
  single: false,
  currency: "CNY",
  value: 0,
  updatedAt: "2026-12-17",
  ...o,
});

function plan(holdings: Holding[]): PlanDoc {
  const p = emptyPlan();
  p.holdings = holdings;
  p.settings.fx.HKD = 0.9;
  return p;
}

const sample = () =>
  plan([
    h({ name: "恒生科技联接C", theme: "恒生科技", value: 6_000_000 }),
    h({ name: "现金", kind: "cash", value: 1_000_000 }),
    h({ name: "债券A", kind: "bond", value: 1_500_000 }),
    h({ name: "标普500", region: "global", value: 500_000 }),
    h({ name: "理想汽车", theme: "理想汽车", single: true, currency: "HKD", value: 1_000_000 }),
  ]);

describe("toCny / exposures", () => {
  it("converts with fx", () => expect(toCny({ currency: "HKD", value: 100 }, sample().settings)).toBe(90));
  it("splits mixed products by equity share", () => {
    const e = exposures(h({ kind: "mixed", region: "global", equityShare: 0.4, value: 100 }), sample().settings);
    expect(e.global_equity).toBeCloseTo(40);
    expect(e.bond).toBeCloseTo(60);
  });
});

describe("summarize", () => {
  const sum = summarize(sample());
  it("totals and sleeves", () => {
    expect(sum.total).toBe(9_900_000);
    const cn = sum.sleeves.find((s) => s.key === "cn_equity")!;
    expect(cn.amount).toBe(6_900_000);
    expect(cn.offRange).toBeCloseTo(6_900_000 - 0.3 * 9_900_000);
  });
  it("groups single stocks", () => {
    expect(sum.singles[0]).toMatchObject({ key: "理想汽车", amount: 900_000 });
  });
  it("stress test applies per-category shocks", () => {
    // 恒生科技 -45%,理想 -50%,标普 -30%,债券 -5%
    expect(sum.stress.loss).toBeCloseTo(6_000_000 * 0.45 + 900_000 * 0.5 + 500_000 * 0.3 + 1_500_000 * 0.05);
  });
  it("financial independence numbers", () => {
    expect(sum.fiNumber).toBeCloseTo(400_000 / 0.035);
    expect(sum.reserveYears).toBeCloseTo(2.5);
  });
});

describe("suggestions", () => {
  const list = suggestions(sample(), "2026-12-18");
  const ids = list.map((s) => s.id);
  it("flags over- and under-weight sleeves with batch plans", () => {
    const over = list.find((s) => s.id === "over-cn_equity")!;
    expect(over.level).toBe("high");
    expect(over.batch?.months).toBe(12);
    expect(ids).toContain("under-global_equity");
  });
  it("flags reserve shortfall, single stock, C class", () => {
    expect(ids).toContain("reserve-years");
    expect(ids).toContain("single-理想汽车");
    expect(ids).toContain("c-class");
  });
  it("orders by severity", () => {
    const levels = list.map((s) => s.level);
    expect(levels.indexOf("info")).toBeGreaterThan(levels.lastIndexOf("high"));
  });
  it("warns about maturity and stale values", () => {
    const p = sample();
    p.holdings.push(h({ name: "逆回购", kind: "cash", value: 1, maturity: "2027-01-05", updatedAt: "2026-10-01" }));
    const ids2 = suggestions(p, "2026-12-18").map((s) => s.id);
    expect(ids2.some((i) => i.startsWith("maturity-"))).toBe(true);
    expect(ids2).toContain("stale-values");
  });
  it("is empty for an empty plan", () => expect(suggestions(emptyPlan(), "2026-12-18")).toEqual([]));
});

describe("actions", () => {
  it("batches monthly", () => {
    const a = batchActions("减持", 1_200_000, 12, "2026-12-31", "src");
    expect(a).toHaveLength(12);
    expect(a[1].due).toBe("2027-01-31");
    expect(a[2].due).toBe("2027-02-28");
    expect(a[0].amount).toBe(100_000);
  });
  it("completing a recurring action schedules the next", () => {
    const [a] = batchActions("更新市值", 0, 1, "2026-12-01");
    const next = completeAction([{ ...a, recur: "monthly" }], a.id, "2026-12-02");
    expect(next).toHaveLength(2);
    expect(next[1]).toMatchObject({ status: "todo", due: "2027-01-01" });
  });
  it("buckets by date", () => {
    const acts = [
      ...batchActions("x", 3, 3, "2026-11-20"),
    ];
    const b = bucketActions(acts, "2026-12-18");
    expect(b.overdue).toHaveLength(1);
    expect(b.thisMonth).toHaveLength(1);
    expect(b.later).toHaveLength(1);
  });
});

describe("model", () => {
  it("addMonths clamps month end", () => expect(addMonths("2027-01-31", 1)).toBe("2027-02-28"));
  it("normalizePlan fills defaults and survives junk", () => {
    expect(normalizePlan(null).holdings).toEqual([]);
    const p = normalizePlan({ holdings: [{ name: "a", value: "5" }], settings: { fx: { EUR: 8 } } });
    expect(p.holdings[0].value).toBe(5);
    expect(p.settings.fx.EUR).toBe(8);
    expect(p.settings.fx.HKD).toBeGreaterThan(0);
  });
});
