/** 投资计划:把一个想法变成有日期、有条件、有认错线的契约,然后每天督促你执行。
 *
 *  这一页的出口是「今天该做什么」那一句话。其余所有东西——建仓表、触发条件、
 *  证伪清单——都是为了让那句话可信。
 *
 *  规则定稿后不提供"修改"入口,只能作废重来。允许随手改规则的计划等于没有规则,
 *  而真正需要纪律的时刻,正是最想把线往下挪一点的时刻。
 */
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle, ArrowRight, Check, ClipboardList, Info, Loader2, Plus,
  Target, Trash2, TrendingDown, Undo2,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  api, type Plan as PlanData, type PlanFeasibility, type PlanSummary,
  type PlanSuggestion, type PlanTrancheSpec,
} from "@/lib/api";
import { Feasibility } from "@/pages/plan/Feasibility";
import { Holdings } from "@/pages/plan/Holdings";

const money = (v: number) => v.toLocaleString("zh-CN", { maximumFractionDigits: 0 });

const HEADLINE_TONE: Record<string, string> = {
  falsified: "border-destructive/50 bg-destructive/[0.06]",
  take_profit: "border-amber-500/50 bg-amber-500/[0.06]",
  trigger_met: "border-primary/50 bg-primary/[0.07]",
  instalment_due: "border-primary/40 bg-primary/[0.05]",
  hold: "",
};

const inputCls =
  "w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus:border-primary/60";

/** 默认值的出处。看不见它,用户就没法判断该不该改这个数。 */
function Why({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
      <Info className="mt-[2px] h-3 w-3 shrink-0 opacity-70" />
      <span>{children}</span>
    </p>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-xs text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground/80">{hint}</span>}
    </label>
  );
}

// ── 建计划 ───────────────────────────────────────────────────────────────────

function Create({ onCreated }: { onCreated: (plan: PlanData) => void }) {
  const [symbol, setSymbol] = useState("0700");
  const [market, setMarket] = useState("hk");
  const [name, setName] = useState("");
  const [total, setTotal] = useState(3_000_000);
  const [years, setYears] = useState(5);
  const [multiple, setMultiple] = useState(2);
  const [thesis, setThesis] = useState("");
  const [months, setMonths] = useState(12);
  const [calendarPct, setCalendarPct] = useState(40);
  const [pricePct, setPricePct] = useState(30);
  const [priceBelow, setPriceBelow] = useState(300);
  const [signalLabel, setSignalLabel] = useState("");
  const [falsifiers, setFalsifiers] = useState<string[]>([""]);
  const [takeProfits, setTakeProfits] = useState<string[]>([""]);
  const [feasibility, setFeasibility] = useState<PlanFeasibility | null>(null);
  // 推导出来的默认值连同出处一起留着,好在每个字段旁边说明它从哪来。
  const [why, setWhy] = useState<PlanSuggestion | null>(null);
  // 用户动过的字段不再被二次推导覆盖——那是他的判断,不该被数据冲掉。
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const touch = (key: string) => setTouched((prev) => new Set(prev).add(key));
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);

  const signalPct = Math.max(0, 100 - calendarPct - pricePct);
  const amounts = {
    calendar: Math.round((total * calendarPct) / 100),
    price: Math.round((total * pricePct) / 100),
    signal: total - Math.round((total * calendarPct) / 100) - Math.round((total * pricePct) / 100),
  };

  const check = async () => {
    setChecking(true);
    try {
      const data = await api.getPlanFeasibility({
        symbol, market, target_multiple: multiple, years,
      });
      setFeasibility(data);
      setWhy(data.suggestion);

      // 只填用户没动过的字段。他改过的数字代表他的判断,数据不该覆盖它。
      const s = data.suggestion;
      if (!touched.has("months")) setMonths(s.months.value);
      if (!touched.has("priceBelow")) setPriceBelow(s.price_below.value);
      if (!touched.has("split")) {
        setCalendarPct(s.split.calendar);
        setPricePct(s.split.price);
      }
      if (!touched.has("falsifiers") && s.falsifiers.length) {
        // 接在用户已写的后面,不动他写过的东西。
        setFalsifiers((prev) => [
          ...prev.filter((f) => f.trim()), ...s.falsifiers.map((f) => f.text),
        ]);
      }
      if (!touched.has("takeProfits")) {
        setTakeProfits((prev) => [
          ...prev.filter((t) => t.trim()), s.take_profit.text,
        ]);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "分析失败");
    } finally {
      setChecking(false);
    }
  };

  const save = async () => {
    const tranches: PlanTrancheSpec[] = [];
    if (amounts.calendar > 0) {
      tranches.push({ kind: "calendar", label: `底仓分 ${months} 个月买入`,
                      amount: amounts.calendar, months });
    }
    if (amounts.price > 0) {
      tranches.push({ kind: "price", label: `跌到 ${priceBelow}`, amount: amounts.price,
                      metric: "price", below: priceBelow });
    }
    if (amounts.signal > 0) {
      tranches.push({ kind: "signal", label: signalLabel || "等基本面拐点信号",
                      amount: amounts.signal });
    }
    setSaving(true);
    try {
      onCreated(await api.createPlan({
        symbol, market, name: name || symbol, total_amount: total, years,
        target_multiple: multiple, start_date: "", thesis,
        tranches,
        falsifiers: falsifiers.filter((f) => f.trim()),
        take_profits: takeProfits.filter((t) => t.trim()),
      }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const list = (items: string[], set: (v: string[]) => void, placeholder: string) => (
    <div className="space-y-2">
      {items.map((value, i) => (
        <div key={i} className="flex gap-2">
          <input
            className={inputCls}
            value={value}
            placeholder={placeholder}
            onChange={(e) => set(items.map((v, j) => (j === i ? e.target.value : v)))}
          />
          {items.length > 1 && (
            <button
              type="button"
              onClick={() => set(items.filter((_, j) => j !== i))}
              className="shrink-0 rounded-lg border px-2 text-muted-foreground transition hover:text-foreground"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ))}
      <button
        type="button"
        onClick={() => set([...items, ""])}
        className="inline-flex items-center gap-1 text-xs text-muted-foreground transition hover:text-foreground"
      >
        <Plus className="h-3 w-3" />再加一条
      </button>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-4 rounded-2xl border bg-card p-5 sm:grid-cols-2">
        <Field label="股票代码">
          <input className={inputCls} value={symbol} onChange={(e) => setSymbol(e.target.value)} />
        </Field>
        <Field label="市场">
          <select className={inputCls} value={market} onChange={(e) => setMarket(e.target.value)}>
            <option value="hk">港股</option>
            <option value="us">美股</option>
            <option value="cn">A 股</option>
          </select>
        </Field>
        <Field label="名称(可留空)">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)}
                 placeholder="腾讯控股" />
        </Field>
        <Field label="总投入">
          <input className={inputCls} type="number" value={total}
                 onChange={(e) => setTotal(Number(e.target.value))} />
        </Field>
        <Field label="年限">
          <input className={inputCls} type="number" value={years}
                 onChange={(e) => setYears(Number(e.target.value))} />
        </Field>
        <Field label="目标倍数" hint="2 = 翻倍">
          <input className={inputCls} type="number" step="0.1" value={multiple}
                 onChange={(e) => setMultiple(Number(e.target.value))} />
        </Field>
      </div>

      <button
        type="button"
        onClick={check}
        disabled={checking}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-4 py-2.5 text-sm font-medium text-primary transition hover:bg-primary/15 disabled:opacity-50 sm:w-auto"
      >
        {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Target className="h-4 w-4" />}
        {why ? "按最新行情重新推算" : "分析这只股票,并据此填好下面的计划"}
      </button>

      {feasibility && <Feasibility data={feasibility} />}

      <div className="space-y-4 rounded-2xl border bg-card p-5">
        <div>
          <h2 className="text-[15px] font-medium">买入逻辑</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            用自己的话写清楚你为什么买。没有它,后面就没有任何东西可以被推翻。
          </p>
        </div>
        <textarea
          className={cn(inputCls, "min-h-[80px] resize-y")}
          value={thesis}
          onChange={(e) => setThesis(e.target.value)}
          placeholder="例:核心业务每年增长 8-10%;资本开支下降后自由现金流转正,估值有修复空间;回购恢复"
        />
      </div>

      <div className="space-y-4 rounded-2xl border bg-card p-5">
        <div>
          <h2 className="text-[15px] font-medium">资金怎么分</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            全压在第一批,跌下去就没有子弹;全压在后两批,涨上去就踏空。
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={`日历批 ${calendarPct}% · ${money(amounts.calendar)}`} hint="到日子就买,不看价格">
            <input type="range" min={0} max={100} step={5} value={calendarPct}
                   onChange={(e) => setCalendarPct(Number(e.target.value))} className="w-full" />
          </Field>
          <Field label={`价格批 ${pricePct}% · ${money(amounts.price)}`} hint="跌到位才买">
            <input type="range" min={0} max={100} step={5} value={pricePct}
                   onChange={(e) => setPricePct(Number(e.target.value))} className="w-full" />
          </Field>
          <Field label={`信号批 ${signalPct}% · ${money(amounts.signal)}`} hint="等基本面拐点">
            <div className="pt-2 text-xs text-muted-foreground">剩余自动分配</div>
          </Field>
        </div>

        {why && <Why>{why.split.reason}</Why>}

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="日历批分几个月">
            <input className={inputCls} type="number" value={months}
                   onChange={(e) => { touch("months"); setMonths(Number(e.target.value)); }} />
            {why && <Why>{why.months.reason}</Why>}
          </Field>
          <Field label="价格批触发价">
            <input className={inputCls} type="number" value={priceBelow}
                   onChange={(e) => { touch("priceBelow"); setPriceBelow(Number(e.target.value)); }} />
            {why && <Why>{why.price_below.reason}</Why>}
          </Field>
          <Field label="信号批的条件">
            <input className={inputCls} value={signalLabel}
                   onChange={(e) => setSignalLabel(e.target.value)}
                   placeholder="资本开支环比下降且回购恢复" />
          </Field>
        </div>
      </div>

      <div className="space-y-4 rounded-2xl border bg-card p-5">
        <div>
          <h2 className="text-[15px] font-medium">什么情况算我判断错了</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            买入之前写下来。任何一条出现,系统会把它顶到最前面,盖过所有加仓指令。
          </p>
        </div>
        {list(falsifiers, (v) => { touch("falsifiers"); setFalsifiers(v); },
              "例:2028 年资本开支仍未下降")}
        {why?.falsifiers.map((f) => <Why key={f.text}>{f.reason}</Why>)}
      </div>

      <div className="space-y-4 rounded-2xl border bg-card p-5">
        <div>
          <h2 className="text-[15px] font-medium">什么时候开始卖</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            同样提前定好。目的不是卖在最高点,是把一部分利润真正落袋。
          </p>
        </div>
        {list(takeProfits, (v) => { touch("takeProfits"); setTakeProfits(v); },
              "例:估值回到 18 倍以上,每涨一段卖 10%")}
        {why && <Why>{why.take_profit.reason}</Why>}
      </div>

      <button
        type="button"
        onClick={save}
        disabled={saving || !thesis.trim()}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-[15px] font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-50 sm:w-auto"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ClipboardList className="h-4 w-4" />}
        {thesis.trim() ? "定稿这份计划" : "先写下买入逻辑"}
      </button>
      <p className="text-xs text-muted-foreground">
        定稿后规则不可修改,只能作废重来——真正需要纪律的时刻,正是最想把线往下挪的时刻。
      </p>
    </div>
  );
}

// ── 计划详情 ─────────────────────────────────────────────────────────────────

function Detail({ plan, onChange, onBack }: {
  plan: PlanData; onChange: (p: PlanData) => void; onBack: () => void;
}) {
  const h = plan.today.headline;
  const executed = new Set(plan.executed.map((e) => e.index));

  const call = async (fn: () => Promise<PlanData>) => {
    try {
      onChange(await fn());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "操作失败");
    }
  };

  return (
    <div className="space-y-6">
      <button type="button" onClick={onBack}
              className="text-xs text-muted-foreground transition hover:text-foreground">
        ← 所有计划
      </button>

      <div className={cn("space-y-3 rounded-2xl border p-5", HEADLINE_TONE[h.kind] || "bg-card")}>
        <div className="flex items-start gap-3">
          {h.kind === "falsified" && <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />}
          {h.kind === "take_profit" && <TrendingDown className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />}
          {h.kind === "hold" && <Check className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />}
          {(h.kind === "trigger_met" || h.kind === "instalment_due") &&
            <ArrowRight className="mt-0.5 h-5 w-5 shrink-0 text-primary" />}
          <div className="min-w-0">
            <p className="text-[17px] font-semibold">{h.title}</p>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{h.detail}</p>
          </div>
        </div>
        {h.items.length > 0 && (
          <ul className="space-y-1 pl-8">
            {h.items.map((item) => (
              <li key={item} className="text-sm tabular-nums">· {item}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid grid-cols-3 gap-3">
        {[
          { label: "已投入", value: money(plan.invested) },
          { label: "剩余", value: money(plan.remaining) },
          { label: "现价", value: plan.readings.price ? plan.readings.price.toFixed(2) : "—" },
        ].map((row) => (
          <div key={row.label} className="rounded-2xl border bg-card p-4">
            <p className="text-xs text-muted-foreground">{row.label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{row.value}</p>
          </div>
        ))}
      </div>

      {plan.share_of_assets && (
        <p className="rounded-xl border border-dashed px-4 py-3 text-sm leading-relaxed text-muted-foreground">
          这笔 {(plan.total_amount / 10_000).toFixed(0)} 万是你全部资产的{" "}
          <span className="font-medium text-foreground">
            {(plan.share_of_assets.weight * 100).toFixed(1)}%
          </span>
          (总资产 {(plan.share_of_assets.total_assets / 10_000).toFixed(0)} 万,
          截至 {plan.share_of_assets.as_of})。同样一次大回撤,压上多少身家决定了
          它是学费还是别的东西。
        </p>
      )}

      {plan.price_error && (
        <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
          取不到现价({plan.price_error}),价格类触发条件这次没有判断。
        </p>
      )}

      <div className="space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="text-[15px] font-medium">买入逻辑</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">{plan.thesis}</p>
      </div>

      <div className="space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="text-[15px] font-medium">触发条件</h2>
        <ul className="space-y-2">
          {plan.today.triggers.map((t) => (
            <li key={t.key} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                <span className={cn("mr-2 rounded-full px-2 py-0.5 text-xs",
                  t.state === "met" && "bg-primary/15 text-primary",
                  t.state === "waiting" && "bg-muted text-muted-foreground",
                  t.state === "manual" && "border text-muted-foreground",
                  t.state === "unknown" && "bg-amber-500/15 text-amber-600")}>
                  {{ met: "已成立", waiting: "等待中", manual: "人工确认", unknown: "无读数" }[t.state]}
                </span>
                {t.label}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {money(t.amount)}
                {t.distance_pct !== null && t.distance_pct !== undefined &&
                  ` · 还差 ${(t.distance_pct * 100).toFixed(0)}%`}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="text-[15px] font-medium">建仓表</h2>
        <ul className="space-y-1.5">
          {plan.instalments.map((i) => {
            const done = executed.has(i.index);
            const due = i.due_date <= plan.today.today;
            return (
              <li key={i.index}
                  className={cn("flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm",
                    done && "bg-primary/[0.06]", !done && due && "bg-amber-500/[0.07]")}>
                <span className="tabular-nums">
                  第 {i.index} 笔 · {i.due_date} · {money(i.amount)}
                </span>
                {done ? (
                  <button type="button"
                          onClick={() => call(() => api.undoPlanInstalment(plan.id, i.index))}
                          className="inline-flex items-center gap-1 text-xs text-muted-foreground transition hover:text-foreground">
                    <Undo2 className="h-3 w-3" />已买入
                  </button>
                ) : (
                  <button type="button"
                          onClick={() => call(() => api.executePlanInstalment(plan.id, i.index))}
                          className="rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary transition hover:bg-primary/15">
                    标记买入
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {plan.falsifiers.length > 0 && (
        <div className="space-y-3 rounded-2xl border bg-card p-5">
          <div>
            <h2 className="text-[15px] font-medium">认错条件</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              勾上任何一条,它会盖过所有加仓指令。
            </p>
          </div>
          <ul className="space-y-2">
            {plan.falsifiers.map((f) => {
              const flagged = Boolean(plan.falsifier_flags[f]);
              return (
                <li key={f} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" checked={flagged} className="mt-1"
                         onChange={(e) => call(() => api.flagPlanFalsifier(plan.id, f, e.target.checked))} />
                  <span className={cn(flagged && "font-medium text-destructive")}>{f}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {plan.take_profits.length > 0 && (
        <div className="space-y-2 rounded-2xl border bg-card p-5">
          <h2 className="text-[15px] font-medium">止盈规则</h2>
          <ul className="space-y-1 text-sm text-muted-foreground">
            {plan.take_profits.map((t) => <li key={t}>· {t}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

// ── 页面 ─────────────────────────────────────────────────────────────────────

export function Plan() {
  const [items, setItems] = useState<PlanSummary[] | null>(null);
  const [current, setCurrent] = useState<PlanData | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems((await api.listPlans()).items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const open = async (id: string) => {
    try {
      setCurrent(await api.getPlan(id));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "打开失败");
    }
  };

  const shell = (children: React.ReactNode) => (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-7 sm:px-6 sm:py-9">
      <div className="flex items-start gap-4">
        <div className="mt-1 grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/10">
          <ClipboardList className="h-5 w-5" strokeWidth={1.8} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="page-kicker">Investment plan</p>
          <h1 className="mt-1.5 text-[30px] font-semibold leading-tight tracking-[-0.035em] sm:text-[32px]">
            投资计划
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            先把规则写死,再让它每天告诉你下一步做什么。
          </p>
        </div>
      </div>
      {children}
    </div>
  );

  if (error) {
    return shell(
      <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">{error}</p>,
    );
  }
  if (current) {
    return shell(
      <Detail plan={current} onChange={setCurrent}
              onBack={() => { setCurrent(null); void load(); }} />,
    );
  }
  if (creating) {
    return shell(
      <>
        <button type="button" onClick={() => setCreating(false)}
                className="text-xs text-muted-foreground transition hover:text-foreground">
          ← 所有计划
        </button>
        <Create onCreated={(p) => { setCreating(false); setCurrent(p); }} />
      </>,
    );
  }
  if (!items) {
    return shell(
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />载入中…
      </div>,
    );
  }

  return shell(
    <div className="space-y-6">
      <Holdings />

      <div className="space-y-4">
      <button
        type="button"
        onClick={() => setCreating(true)}
        className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-90"
      >
        <Plus className="h-4 w-4" />新建计划
      </button>

      {items.length === 0 ? (
        <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          还没有计划。先选一只股票、定一个目标,看看它有多苛刻。
        </p>
      ) : (
        <ul className="space-y-3">
          {items.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => void open(p.id)}
                className="flex w-full items-center justify-between gap-3 rounded-2xl border bg-card p-5 text-left transition hover:border-primary/40"
              >
                <span>
                  <span className="block text-[15px] font-medium">{p.name}</span>
                  <span className="mt-0.5 block text-sm text-muted-foreground tabular-nums">
                    {money(p.total_amount)} · {p.years} 年 · 建于 {p.created_at}
                  </span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
      </div>
    </div>,
  );
}
