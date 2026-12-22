/** 投资计划:数据模型、默认参数、日期工具。
 *
 *  整份计划是一个文档(持仓 + 参数 + 行动 + 笔记),由后端 /plan/state 整体存取。
 *  分析与建议都在 analysis.ts 里用纯函数算,不落库——改了持仓,建议跟着变。
 */

export type Currency = "CNY" | "HKD" | "EUR" | "USD";
export const CURRENCIES: Currency[] = ["CNY", "HKD", "EUR", "USD"];

/** 资产形态。mixed 是股债混合产品(投顾组合一类),按 equityShare 拆成股票和债券两部分。 */
export type AssetKind = "cash" | "bond" | "equity" | "mixed";
/** 股票部分的地区。现金和债券忽略这个字段。 */
export type Region = "cn" | "global";

export interface Holding {
  id: string;
  platform: string;
  name: string;
  code?: string;
  /** 投资方向,用于合并同一方向的不同产品,如「恒生科技」 */
  theme: string;
  kind: AssetKind;
  region: Region;
  /** 是否单只股票(理想、腾讯、英伟达…) */
  single: boolean;
  /** mixed 产品里股票的占比 0~1 */
  equityShare?: number;
  currency: Currency;
  /** 原币市值 */
  value: number;
  /** 原币持有盈亏,可空 */
  pnl?: number | null;
  /** 到期日(逆回购、定期等),YYYY-MM-DD */
  maturity?: string;
  /** 市值最后更新日期,YYYY-MM-DD */
  updatedAt: string;
  note?: string;
}

/** 四个配置大类:生活费桶、债券、中国港股股票、全球股票。 */
export type SleeveKey = "reserve" | "bond" | "cn_equity" | "global_equity";
export const SLEEVES: { key: SleeveKey; label: string; hint: string }[] = [
  { key: "reserve", label: "生活费桶", hint: "现金、货基、逆回购" },
  { key: "bond", label: "债券", hint: "债券基金、混合产品的债券部分" },
  { key: "cn_equity", label: "中国港股股票", hint: "恒生科技、A股指数、中概个股" },
  { key: "global_equity", label: "全球股票", hint: "标普、纳指、全球指数、海外个股" },
];

export interface Range {
  min: number;
  max: number;
}

export interface PlanSettings {
  /** 1 单位外币 = 多少人民币 */
  fx: Record<Exclude<Currency, "CNY">, number>;
  annualExpense: number;
  monthlyInvest: number;
  /** 财务自由的安全提取率,如 0.035 */
  withdrawalRate: number;
  /** 生活费桶要覆盖几年开支 */
  reserveYears: number;
  /** 能承受的最大组合亏损,如 0.5 */
  maxDrawdown: number;
  /** 单只股票占总资产的上限 */
  singleStockMax: number;
  /** 减仓/补仓默认分几个月做完 */
  batchMonths: number;
  targets: Record<SleeveKey, Range>;
  /** 压力测试:各类资产的假设跌幅(负数) */
  shocks: { cn_equity: number; global_equity: number; single: number; bond: number };
}

export type ActionStatus = "todo" | "done" | "skipped";
export type Recur = "none" | "monthly" | "quarterly" | "yearly";

export interface PlanAction {
  id: string;
  title: string;
  detail?: string;
  /** YYYY-MM-DD */
  due: string;
  status: ActionStatus;
  /** 涉及金额(人民币),可空 */
  amount?: number | null;
  recur: Recur;
  /** 由哪条建议生成,避免重复加入 */
  sourceId?: string;
  doneAt?: string;
}

export interface PlanNote {
  id: string;
  date: string;
  text: string;
}

export interface PlanDoc {
  version: 1;
  holdings: Holding[];
  settings: PlanSettings;
  actions: PlanAction[];
  notes: PlanNote[];
}

export const DEFAULT_SETTINGS: PlanSettings = {
  fx: { HKD: 0.92, EUR: 7.7, USD: 7.2 },
  annualExpense: 400_000,
  monthlyInvest: 10_000,
  withdrawalRate: 0.035,
  reserveYears: 3,
  maxDrawdown: 0.5,
  singleStockMax: 0.05,
  batchMonths: 12,
  targets: {
    reserve: { min: 0.12, max: 0.15 },
    bond: { min: 0.2, max: 0.25 },
    cn_equity: { min: 0.2, max: 0.3 },
    global_equity: { min: 0.3, max: 0.35 },
  },
  shocks: { cn_equity: -0.45, global_equity: -0.3, single: -0.5, bond: -0.05 },
};

export function emptyPlan(): PlanDoc {
  return { version: 1, holdings: [], settings: structuredClone(DEFAULT_SETTINGS), actions: [], notes: [] };
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** 校验并补齐文档;缺字段回退默认值,绝不抛错。 */
export function normalizePlan(raw: unknown): PlanDoc {
  if (!isObj(raw)) return emptyPlan();
  const s = isObj(raw.settings) ? raw.settings : {};
  const settings: PlanSettings = {
    ...DEFAULT_SETTINGS,
    ...(s as Partial<PlanSettings>),
    fx: { ...DEFAULT_SETTINGS.fx, ...(isObj(s.fx) ? (s.fx as PlanSettings["fx"]) : {}) },
    targets: { ...DEFAULT_SETTINGS.targets, ...(isObj(s.targets) ? (s.targets as PlanSettings["targets"]) : {}) },
    shocks: { ...DEFAULT_SETTINGS.shocks, ...(isObj(s.shocks) ? (s.shocks as PlanSettings["shocks"]) : {}) },
  };
  const holdings = (Array.isArray(raw.holdings) ? raw.holdings : [])
    .filter(isObj)
    .map((h) => ({
      kind: "equity",
      region: "cn",
      single: false,
      currency: "CNY",
      theme: String(h.name ?? ""),
      platform: "",
      updatedAt: "",
      ...h,
      id: String(h.id ?? newId("h")),
      value: Number(h.value) || 0,
    })) as Holding[];
  const actions = (Array.isArray(raw.actions) ? raw.actions : [])
    .filter(isObj)
    .map((a) => ({ status: "todo", recur: "none", ...a, id: String(a.id ?? newId("a")) })) as PlanAction[];
  const notes = (Array.isArray(raw.notes) ? raw.notes : []).filter(isObj) as unknown as PlanNote[];
  return { version: 1, holdings, settings, actions, notes };
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

// ── 日期(本地时区) ──────────────────────────────────────────────────────────

export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function parseYmd(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(s: string, n: number): string {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

/** 加月份,月末日期向下取整(1月31日 + 1个月 = 2月28/29日)。 */
export function addMonths(s: string, n: number): string {
  const d = parseYmd(s);
  const day = d.getDate();
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, last));
  return ymd(target);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parseYmd(to).getTime() - parseYmd(from).getTime()) / 86_400_000);
}
