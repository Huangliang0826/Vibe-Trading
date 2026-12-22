/** 投资计划:持仓、目标配置、规则建议和行动清单。
 *
 *  数据存在后端 /plan/state(本机文件),浏览器 localStorage 只做离线缓存。
 *  建议由 lib/plan/analysis.ts 的纯函数从持仓和参数算出,不是模型生成的。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  CalendarClock,
  Check,
  ClipboardList,
  Download,
  Info,
  Lightbulb,
  ListTodo,
  Pencil,
  PieChart,
  Plus,
  Settings2,
  SkipForward,
  Trash2,
  Upload,
  Wallet,
  Coins,
  Target,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import {
  CURRENCIES,
  SLEEVES,
  emptyPlan,
  newId,
  normalizePlan,
  ymd,
  type AssetKind,
  type Currency,
  type Holding,
  type PlanAction,
  type PlanDoc,
  type Recur,
} from "@/lib/plan/model";
import {
  batchActions,
  bucketActions,
  completeAction,
  suggestions as buildSuggestions,
  summarize,
  toCny,
  type Level,
  type Suggestion,
  type Summary,
} from "@/lib/plan/analysis";
import { Commitment } from "@/pages/plan/Commitment";
import { Costs } from "@/pages/plan/Costs";
import { RealPriceHistory } from "@/pages/plan/Holdings";

const CACHE_KEY = "plan-cache-v1";

// ── 格式化 ──────────────────────────────────────────────────────────────────
const fmtWan = (n: number) => `${(n / 10_000).toLocaleString("zh-CN", { maximumFractionDigits: n >= 1_000_000 ? 0 : 1 })} 万`;
const fmtMoney = (n: number) => n.toLocaleString("zh-CN", { maximumFractionDigits: 0 });
const fmtPct = (n: number) => `${(n * 100).toFixed(1)}%`;

const inputCls =
  "w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20";
const btnPrimary =
  "inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-50";
const btnGhost =
  "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-40";
const card = "rounded-2xl border bg-card p-5";

const LEVEL_META: Record<Level, { label: string; cls: string; icon: typeof Info }> = {
  high: { label: "优先", cls: "bg-red-500/10 text-red-600 dark:text-red-400", icon: AlertTriangle },
  medium: { label: "注意", cls: "bg-amber-500/10 text-amber-700 dark:text-amber-400", icon: Lightbulb },
  info: { label: "参考", cls: "bg-muted text-muted-foreground", icon: Info },
};

const KIND_LABEL: Record<AssetKind, string> = { cash: "现金", bond: "债券", equity: "股票", mixed: "股债混合" };
const RECUR_LABEL: Record<Recur, string> = { none: "一次", monthly: "每月", quarterly: "每季", yearly: "每年" };

// ── 数据 ────────────────────────────────────────────────────────────────────
type SaveState = "loading" | "saved" | "saving" | "offline";

function readCache(): PlanDoc | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? normalizePlan(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function writeCache(plan: PlanDoc) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(plan));
  } catch {
    /* 存储不可用时只依赖后端 */
  }
}

function usePlan() {
  const [plan, setPlan] = useState<PlanDoc>(() => readCache() ?? emptyPlan());
  const [state, setState] = useState<SaveState>("loading");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getPlanState()
      .then((res) => {
        if (cancelled) return;
        if (res.plan) {
          const p = normalizePlan(res.plan);
          setPlan(p);
          writeCache(p);
        } else {
          // 后端还没有计划,但浏览器里有离线时的改动:补传上去
          const cached = readCache();
          if (cached && cached.holdings.length) void api.putPlanState(cached).catch(() => undefined);
        }
        setState("saved");
      })
      .catch(() => {
        if (!cancelled) setState("offline");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const push = useCallback((p: PlanDoc) => {
    if (timer.current) clearTimeout(timer.current);
    setState("saving");
    timer.current = setTimeout(() => {
      api
        .putPlanState(p)
        .then(() => setState("saved"))
        .catch(() => setState("offline"));
    }, 600);
  }, []);

  const update = useCallback(
    (fn: (p: PlanDoc) => PlanDoc) => {
      setPlan((prev) => {
        const next = fn(prev);
        if (next === prev) return prev;
        writeCache(next);
        push(next);
        return next;
      });
    },
    [push],
  );

  return { plan, update, state };
}

// ── 小组件 ──────────────────────────────────────────────────────────────────

/** 数字输入:显示值 = 实际值 / scale,失焦或回车时提交。 */
function NumInput({
  value,
  onCommit,
  scale = 1,
  digits = 2,
  className,
  ...rest
}: {
  value: number;
  onCommit: (v: number) => void;
  scale?: number;
  digits?: number;
  className?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const show = useCallback((v: number) => String(Number((v / scale).toFixed(digits))), [scale, digits]);
  const [text, setText] = useState(show(value));
  useEffect(() => setText(show(value)), [value, show]);
  const commit = () => {
    const n = Number(text.replace(/,/g, ""));
    if (Number.isFinite(n) && n * scale !== value) onCommit(n * scale);
    else setText(show(value));
  };
  return (
    <input
      inputMode="decimal"
      className={cn(inputCls, className)}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      {...rest}
    />
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
    </label>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "bad" | "good" }) {
  return (
    <div className="rounded-2xl border bg-card p-4">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-1 text-xl font-semibold tracking-tight",
          tone === "bad" && "text-red-600 dark:text-red-400",
          tone === "good" && "text-primary",
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-1 text-[11px] leading-4 text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">{children}</p>;
}

function LevelChip({ level }: { level: Level }) {
  const m = LEVEL_META[level];
  return <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", m.cls)}>{m.label}</span>;
}

// ── 总览 ────────────────────────────────────────────────────────────────────

function SleeveBars({ sum }: { sum: Summary }) {
  return (
    <div className="space-y-4">
      {sum.sleeves.map((sl) => {
        const over = sl.offRange > 0;
        const under = sl.offRange < 0;
        return (
          <div key={sl.key} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">{sl.label}</span>
              <span className="text-xs text-muted-foreground">
                <b className={cn("text-foreground", over && "text-red-600 dark:text-red-400", under && "text-amber-600 dark:text-amber-400")}>
                  {fmtPct(sl.pct)}
                </b>{" "}
                · 目标 {fmtPct(sl.target.min)}–{fmtPct(sl.target.max)} · {fmtWan(sl.amount)}
              </span>
            </div>
            <div className="relative h-2.5 overflow-hidden rounded-full bg-muted">
              <div
                className="absolute inset-y-0 bg-primary/20"
                style={{ left: `${sl.target.min * 100}%`, width: `${(sl.target.max - sl.target.min) * 100}%` }}
                aria-hidden
              />
              <div
                className={cn("absolute inset-y-0 left-0 rounded-full", over ? "bg-red-500" : under ? "bg-amber-500" : "bg-primary")}
                style={{ width: `${Math.min(100, sl.pct * 100)}%` }}
              />
            </div>
            {sl.offRange !== 0 && (
              <p className="text-[11px] text-muted-foreground">
                {over ? `超出上限约 ${fmtWan(sl.offRange)}` : `低于下限约 ${fmtWan(-sl.offRange)}`}
              </p>
            )}
          </div>
        );
      })}
      <p className="text-[11px] text-muted-foreground">浅色区间是目标范围。股债混合产品按股票占比拆到对应类别。</p>
    </div>
  );
}

function GroupBars({ title, groups, limit = 8 }: { title: string; groups: Summary["themes"]; limit?: number }) {
  const shown = groups.slice(0, limit);
  const rest = groups.slice(limit);
  const restAmt = rest.reduce((t, g) => t + g.amount, 0);
  const restPct = rest.reduce((t, g) => t + g.pct, 0);
  const max = Math.max(...shown.map((g) => g.pct), 0.0001);
  return (
    <div className={card}>
      <p className="mb-3 text-sm font-medium">{title}</p>
      <div className="space-y-2">
        {shown.map((g) => (
          <div key={g.key} className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-2 text-xs sm:grid-cols-[minmax(0,9rem)_1fr_auto]">
            <span className="truncate" title={g.key}>
              {g.key}
            </span>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary/70" style={{ width: `${(g.pct / max) * 100}%` }} />
            </div>
            <span className="w-24 text-right tabular-nums text-muted-foreground">
              {fmtPct(g.pct)} · {fmtWan(g.amount)}
            </span>
          </div>
        ))}
        {rest.length > 0 && (
          <p className="pt-1 text-[11px] text-muted-foreground">
            其余 {rest.length} 项合计 {fmtPct(restPct)} · {fmtWan(restAmt)}
          </p>
        )}
      </div>
    </div>
  );
}

function ActionRow({ a, onDone, onSkip, onDelete }: { a: PlanAction; onDone?: () => void; onSkip?: () => void; onDelete?: () => void }) {
  const done = a.status !== "todo";
  return (
    <div className="flex items-start gap-3 py-2.5">
      <button
        type="button"
        aria-label={done ? "已完成" : "标记完成"}
        disabled={done}
        onClick={onDone}
        className={cn(
          "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border transition",
          done ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary",
        )}
      >
        {a.status === "done" && <Check className="h-3.5 w-3.5" />}
        {a.status === "skipped" && <SkipForward className="h-3 w-3" />}
      </button>
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm", done && "text-muted-foreground line-through")}>{a.title}</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {a.due}
          {a.recur !== "none" && ` · ${RECUR_LABEL[a.recur]}`}
          {a.amount ? ` · ${fmtWan(a.amount)}` : ""}
          {a.detail ? ` · ${a.detail}` : ""}
        </p>
      </div>
      {!done && onSkip && (
        <button type="button" className={btnGhost} onClick={onSkip} title="跳过">
          <SkipForward className="h-3.5 w-3.5" />
        </button>
      )}
      {onDelete && (
        <button type="button" className={btnGhost} onClick={onDelete} title="删除">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

function OverviewPanel({
  plan,
  sum,
  advice,
  today,
  onDone,
  goTab,
}: {
  plan: PlanDoc;
  sum: Summary;
  advice: Suggestion[];
  today: string;
  onDone: (id: string) => void;
  goTab: (t: Tab) => void;
}) {
  const buckets = bucketActions(plan.actions, today);
  const due = [...buckets.overdue, ...buckets.thisMonth];
  const top = advice.filter((s) => s.level !== "info").slice(0, 3);
  const s = plan.settings;

  if (plan.holdings.length === 0)
    return (
      <Empty>
        还没有持仓。到「持仓」里添加,或者在「设置」里导入一份 JSON。
      </Empty>
    );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="总资产" value={fmtWan(sum.total)} hint={`${plan.holdings.length} 项持仓`} />
        <Stat
          label="当前提取率"
          value={fmtPct(sum.withdrawalNow)}
          hint={sum.fiGap > 0 ? `离财务自由线还差 ${fmtWan(sum.fiGap)}` : `已超过财务自由线 ${fmtWan(-sum.fiGap)}`}
          tone={sum.withdrawalNow > s.withdrawalRate ? "bad" : "good"}
        />
        <Stat
          label="生活费桶"
          value={`${sum.reserveYears.toFixed(1)} 年`}
          hint={`目标 ${s.reserveYears} 年开支`}
          tone={sum.reserveYears < s.reserveYears ? "bad" : undefined}
        />
        <Stat
          label="压力测试"
          value={`-${fmtPct(sum.stress.lossPct)}`}
          hint={`约亏 ${fmtWan(sum.stress.loss)},提取率升到 ${fmtPct(sum.stress.withdrawalAfter)}`}
          tone={sum.stress.lossPct > s.maxDrawdown ? "bad" : undefined}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className={card}>
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm font-medium">本月要做</p>
            <button type="button" className={btnGhost} onClick={() => goTab("actions")}>
              全部行动 →
            </button>
          </div>
          {due.length === 0 ? (
            <p className="text-sm text-muted-foreground">本月没有待办。</p>
          ) : (
            <div className="divide-y">
              {due.slice(0, 6).map((a) => (
                <ActionRow key={a.id} a={a} onDone={() => onDone(a.id)} />
              ))}
            </div>
          )}
        </div>
        <div className={card}>
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm font-medium">重点建议</p>
            <button type="button" className={btnGhost} onClick={() => goTab("advice")}>
              全部建议 →
            </button>
          </div>
          {top.length === 0 ? (
            <p className="text-sm text-muted-foreground">没有需要处理的问题。</p>
          ) : (
            <ul className="space-y-3">
              {top.map((sg) => (
                <li key={sg.id} className="flex gap-2 text-sm">
                  <LevelChip level={sg.level} />
                  <span>{sg.title}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className={card}>
        <p className="mb-4 text-sm font-medium">配置 vs 目标</p>
        <SleeveBars sum={sum} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <GroupBars title="按投资方向" groups={sum.themes} />
        <GroupBars title="按平台" groups={sum.platforms} />
      </div>
    </div>
  );
}

// ── 持仓 ────────────────────────────────────────────────────────────────────

function emptyHolding(today: string): Holding {
  return {
    id: newId("h"),
    platform: "",
    name: "",
    theme: "",
    kind: "equity",
    region: "cn",
    single: false,
    currency: "CNY",
    value: 0,
    pnl: null,
    updatedAt: today,
  };
}

function HoldingForm({
  initial,
  platforms,
  themes,
  onSave,
  onCancel,
}: {
  initial: Holding;
  platforms: string[];
  themes: string[];
  onSave: (h: Holding) => void;
  onCancel: () => void;
}) {
  const [h, setH] = useState<Holding>(initial);
  const set = <K extends keyof Holding>(k: K, v: Holding[K]) => setH((p) => ({ ...p, [k]: v }));
  const valid = h.name.trim() && h.platform.trim() && h.value >= 0;
  return (
    <div className={cn(card, "space-y-4")}>
      <datalist id="plan-platforms">
        {platforms.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <datalist id="plan-themes">
        {themes.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="名称">
          <input className={inputCls} value={h.name} onChange={(e) => set("name", e.target.value)} placeholder="基金或股票名称" />
        </Field>
        <Field label="代码(可选)">
          <input className={inputCls} value={h.code ?? ""} onChange={(e) => set("code", e.target.value)} placeholder="013308" />
        </Field>
        <Field label="平台">
          <input className={inputCls} list="plan-platforms" value={h.platform} onChange={(e) => set("platform", e.target.value)} placeholder="国内证券账户" />
        </Field>
        <Field label="投资方向" hint="同一方向的不同产品会合并统计">
          <input className={inputCls} list="plan-themes" value={h.theme} onChange={(e) => set("theme", e.target.value)} placeholder="恒生科技" />
        </Field>
        <Field label="类型">
          <select className={inputCls} value={h.kind} onChange={(e) => set("kind", e.target.value as AssetKind)}>
            {(Object.keys(KIND_LABEL) as AssetKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
        {(h.kind === "equity" || h.kind === "mixed") && (
          <Field label="股票部分的地区">
            <select className={inputCls} value={h.region} onChange={(e) => set("region", e.target.value as Holding["region"])}>
              <option value="cn">中国 / 港股</option>
              <option value="global">全球(中国以外)</option>
            </select>
          </Field>
        )}
        {h.kind === "mixed" && (
          <Field label="股票占比(%)">
            <NumInput value={h.equityShare ?? 0.5} scale={0.01} digits={1} onCommit={(v) => set("equityShare", v)} />
          </Field>
        )}
        {h.kind === "equity" && (
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" checked={h.single} onChange={(e) => set("single", e.target.checked)} />
            单只股票
          </label>
        )}
        <Field label="币种">
          <select className={inputCls} value={h.currency} onChange={(e) => set("currency", e.target.value as Currency)}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label={`市值(${h.currency})`}>
          <NumInput value={h.value} onCommit={(v) => set("value", v)} />
        </Field>
        <Field label={`持有盈亏(${h.currency},可选)`}>
          <NumInput value={h.pnl ?? 0} onCommit={(v) => set("pnl", v)} />
        </Field>
        <Field label="到期日(可选)" hint="逆回购、定期等,到期前 30 天提醒">
          <input type="date" className={inputCls} value={h.maturity ?? ""} onChange={(e) => set("maturity", e.target.value || undefined)} />
        </Field>
      </div>
      <Field label="备注(可选)">
        <input className={inputCls} value={h.note ?? ""} onChange={(e) => set("note", e.target.value)} />
      </Field>
      <div className="flex gap-2">
        <button type="button" className={btnPrimary} disabled={!valid} onClick={() => onSave({ ...h, theme: h.theme.trim() || h.name.trim() })}>
          保存
        </button>
        <button type="button" className="rounded-xl px-4 py-2 text-sm text-muted-foreground hover:text-foreground" onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
}

function HoldingsPanel({ plan, sum, update, today }: { plan: PlanDoc; sum: Summary; update: Updater; today: string }) {
  const [editing, setEditing] = useState<Holding | null>(null);
  const s = plan.settings;
  const platforms = useMemo(() => [...new Set(plan.holdings.map((h) => h.platform).filter(Boolean))], [plan.holdings]);
  const themes = useMemo(() => [...new Set(plan.holdings.map((h) => h.theme).filter(Boolean))], [plan.holdings]);

  const save = (h: Holding) => {
    update((p) => {
      const exists = p.holdings.some((x) => x.id === h.id);
      const next = { ...h, updatedAt: today };
      return { ...p, holdings: exists ? p.holdings.map((x) => (x.id === h.id ? next : x)) : [...p.holdings, next] };
    });
    setEditing(null);
  };
  const setValue = (id: string, value: number) =>
    update((p) => ({ ...p, holdings: p.holdings.map((x) => (x.id === id ? { ...x, value, updatedAt: today } : x)) }));
  const remove = (h: Holding) => {
    if (!window.confirm(`删除「${h.name}」?`)) return;
    update((p) => ({ ...p, holdings: p.holdings.filter((x) => x.id !== h.id) }));
  };
  const touchAll = () => update((p) => ({ ...p, holdings: p.holdings.map((x) => ({ ...x, updatedAt: today })) }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btnPrimary} onClick={() => setEditing(emptyHolding(today))}>
          <Plus className="h-4 w-4" /> 添加持仓
        </button>
        {plan.holdings.length > 0 && (
          <button type="button" className={cn(btnGhost, "border px-3 py-2")} onClick={touchAll} title="市值都已核对,把更新日期设为今天">
            <Check className="h-3.5 w-3.5" /> 全部标记为今天已核对
          </button>
        )}
        <span className="text-xs text-muted-foreground">直接改表格里的市值,回车保存,更新日期会自动变成今天。</span>
      </div>

      {editing && (
        <HoldingForm
          key={editing.id}
          initial={editing}
          platforms={platforms}
          themes={themes}
          onSave={save}
          onCancel={() => setEditing(null)}
        />
      )}

      {plan.holdings.length === 0 && !editing && <Empty>还没有持仓。</Empty>}

      {sum.platforms.map((pf) => {
        const items = plan.holdings
          .filter((h) => (h.platform || "未分类") === pf.key)
          .sort((a, b) => toCny(b, s) - toCny(a, s));
        return (
          <div key={pf.key} className="overflow-hidden rounded-2xl border bg-card">
            <div className="flex items-baseline justify-between gap-2 border-b px-4 py-3">
              <p className="text-sm font-medium">{pf.key}</p>
              <p className="text-xs text-muted-foreground">
                {fmtWan(pf.amount)} · {fmtPct(pf.pct)}
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="text-left text-[11px] text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-normal">名称</th>
                    <th className="px-2 py-2 font-normal">方向 / 类型</th>
                    <th className="px-2 py-2 text-right font-normal">市值(原币)</th>
                    <th className="px-2 py-2 text-right font-normal">人民币</th>
                    <th className="px-2 py-2 text-right font-normal">占比</th>
                    <th className="px-2 py-2 font-normal">更新</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {items.map((h) => {
                    const cny = toCny(h, s);
                    const stale = !h.updatedAt || h.updatedAt < ymd(new Date(Date.now() - 30 * 86_400_000));
                    return (
                      <tr key={h.id} className="align-middle">
                        <td className="px-4 py-2">
                          <p className="max-w-[16rem] truncate" title={h.name}>
                            {h.name}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {h.code}
                            {h.maturity ? ` · 到期 ${h.maturity}` : ""}
                            {h.pnl ? ` · 盈亏 ${fmtMoney(h.pnl)}` : ""}
                          </p>
                        </td>
                        <td className="px-2 py-2 text-xs text-muted-foreground">
                          {h.theme}
                          <br />
                          {KIND_LABEL[h.kind]}
                          {h.single ? " · 个股" : ""}
                          {h.kind !== "cash" && h.kind !== "bond" ? ` · ${h.region === "global" ? "全球" : "中国"}` : ""}
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex items-center justify-end gap-1">
                            <NumInput className="w-32 py-1 text-right text-xs tabular-nums" value={h.value} onCommit={(v) => setValue(h.id, v)} aria-label={`${h.name} 市值`} />
                            <span className="w-8 text-[11px] text-muted-foreground">{h.currency}</span>
                          </div>
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">{fmtMoney(cny)}</td>
                        <td className="px-2 py-2 text-right tabular-nums text-muted-foreground">{fmtPct(sum.total ? cny / sum.total : 0)}</td>
                        <td className={cn("px-2 py-2 text-[11px] text-muted-foreground", stale && "text-amber-600 dark:text-amber-400")}>{h.updatedAt || "—"}</td>
                        <td className="px-2 py-2">
                          <div className="flex justify-end">
                            <button type="button" className={btnGhost} onClick={() => setEditing(h)} aria-label="编辑">
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button type="button" className={btnGhost} onClick={() => remove(h)} aria-label="删除">
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── 建议 ────────────────────────────────────────────────────────────────────

function AdvicePanel({ plan, advice, update, today }: { plan: PlanDoc; advice: Suggestion[]; update: Updater; today: string }) {
  const [note, setNote] = useState("");
  const added = new Set(plan.actions.map((a) => a.sourceId).filter(Boolean));

  const addBatch = (sg: Suggestion) => {
    if (!sg.batch) return;
    const acts = batchActions(sg.batch.title, sg.batch.total, sg.batch.months, today, sg.id);
    update((p) => ({ ...p, actions: [...p.actions, ...acts] }));
  };
  const addNote = () => {
    if (!note.trim()) return;
    update((p) => ({ ...p, notes: [{ id: newId("n"), date: today, text: note.trim() }, ...p.notes] }));
    setNote("");
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">
          建议由规则从你的持仓和「设置」里的参数算出来,改了持仓会自动更新。每条最多给一个动作:加入行动清单后会按月拆成几次。
        </p>
        {advice.length === 0 && <Empty>添加持仓后,这里会出现建议。</Empty>}
        {advice.map((sg) => {
          const Icon = LEVEL_META[sg.level].icon;
          return (
            <div key={sg.id} className={cn(card, "flex gap-3")}>
              <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", sg.level === "high" ? "text-red-500" : sg.level === "medium" ? "text-amber-500" : "text-muted-foreground")} />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <LevelChip level={sg.level} />
                  <p className="text-sm font-medium">{sg.title}</p>
                </div>
                <p className="text-sm leading-relaxed text-muted-foreground">{sg.detail}</p>
                {sg.batch && (
                  <button
                    type="button"
                    className={cn(btnGhost, "mt-1 border px-3 py-1.5")}
                    disabled={added.has(sg.id)}
                    onClick={() => addBatch(sg)}
                  >
                    <ListTodo className="h-3.5 w-3.5" />
                    {added.has(sg.id)
                      ? "已加入行动清单"
                      : `加入行动清单:${sg.batch.months} 个月,每月约 ${fmtWan(sg.batch.total / sg.batch.months)}`}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className={cn(card, "space-y-3")}>
        <p className="text-sm font-medium">投资笔记</p>
        <p className="text-xs text-muted-foreground">记下判断、顾问的意见、为什么这样调仓。复盘时回来看当初是怎么想的。</p>
        <textarea className={cn(inputCls, "min-h-[80px]")} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如:恒生科技上限定在 30%,不再越跌越补。" />
        <button type="button" className={btnPrimary} disabled={!note.trim()} onClick={addNote}>
          <Plus className="h-4 w-4" /> 添加笔记
        </button>
        {plan.notes.length > 0 && (
          <ul className="divide-y">
            {plan.notes.map((n) => (
              <li key={n.id} className="flex gap-3 py-3">
                <span className="shrink-0 text-[11px] text-muted-foreground">{n.date}</span>
                <p className="min-w-0 flex-1 whitespace-pre-wrap text-sm">{n.text}</p>
                <button
                  type="button"
                  className={btnGhost}
                  aria-label="删除笔记"
                  onClick={() => update((p) => ({ ...p, notes: p.notes.filter((x) => x.id !== n.id) }))}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ── 行动 ────────────────────────────────────────────────────────────────────

function ActionsPanel({ plan, update, today }: { plan: PlanDoc; update: Updater; today: string }) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState(today);
  const [amount, setAmount] = useState(0);
  const [recur, setRecur] = useState<Recur>("none");
  const [batch, setBatch] = useState({ title: "", total: 0, months: plan.settings.batchMonths, start: today });
  const [showDone, setShowDone] = useState(false);
  const b = bucketActions(plan.actions, today);

  const add = () => {
    if (!title.trim()) return;
    const a: PlanAction = { id: newId("a"), title: title.trim(), due, status: "todo", amount: amount || null, recur };
    update((p) => ({ ...p, actions: [...p.actions, a] }));
    setTitle("");
    setAmount(0);
  };
  const addBatch = () => {
    if (!batch.title.trim() || batch.total <= 0) return;
    update((p) => ({ ...p, actions: [...p.actions, ...batchActions(batch.title.trim(), batch.total, batch.months, batch.start)] }));
    setBatch((x) => ({ ...x, title: "", total: 0 }));
  };
  const finish = (id: string, status: "done" | "skipped") => update((p) => ({ ...p, actions: completeAction(p.actions, id, today, status) }));
  const remove = (id: string) => update((p) => ({ ...p, actions: p.actions.filter((x) => x.id !== id) }));

  const section = (label: string, list: PlanAction[], tone?: string) =>
    list.length > 0 && (
      <div className={card}>
        <p className={cn("mb-1 text-sm font-medium", tone)}>
          {label} <span className="text-xs font-normal text-muted-foreground">{list.length}</span>
        </p>
        <div className="divide-y">
          {list.map((a) => (
            <ActionRow key={a.id} a={a} onDone={() => finish(a.id, "done")} onSkip={() => finish(a.id, "skipped")} onDelete={() => remove(a.id)} />
          ))}
        </div>
      </div>
    );

  return (
    <div className="space-y-6">
      {plan.actions.filter((a) => a.status === "todo").length === 0 && (
        <Empty>还没有待办。可以在「建议」里一键加入,或者在下面手动添加。</Empty>
      )}
      {section("已过期", b.overdue, "text-red-600 dark:text-red-400")}
      {section("本月", b.thisMonth)}
      {section("之后", b.later)}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className={cn(card, "space-y-3")}>
          <p className="text-sm font-medium">添加一项</p>
          <Field label="要做什么">
            <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="每月更新一次持仓市值" />
          </Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label="日期">
              <input type="date" className={inputCls} value={due} onChange={(e) => setDue(e.target.value)} />
            </Field>
            <Field label="金额(万,可选)">
              <NumInput value={amount} scale={10_000} onCommit={setAmount} />
            </Field>
            <Field label="重复">
              <select className={inputCls} value={recur} onChange={(e) => setRecur(e.target.value as Recur)}>
                {(Object.keys(RECUR_LABEL) as Recur[]).map((r) => (
                  <option key={r} value={r}>
                    {RECUR_LABEL[r]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <button type="button" className={btnPrimary} disabled={!title.trim()} onClick={add}>
            <Plus className="h-4 w-4" /> 添加
          </button>
        </div>

        <div className={cn(card, "space-y-3")}>
          <p className="text-sm font-medium">分批计划</p>
          <p className="text-xs text-muted-foreground">把一笔大额调仓拆成每月一次,避免一次性买卖。</p>
          <Field label="名称">
            <input className={inputCls} value={batch.title} onChange={(e) => setBatch((x) => ({ ...x, title: e.target.value }))} placeholder="减持恒生科技 C 类" />
          </Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label="总额(万)">
              <NumInput value={batch.total} scale={10_000} onCommit={(v) => setBatch((x) => ({ ...x, total: v }))} />
            </Field>
            <Field label="分几个月">
              <NumInput value={batch.months} digits={0} onCommit={(v) => setBatch((x) => ({ ...x, months: Math.max(1, Math.round(v)) }))} />
            </Field>
            <Field label="第一次">
              <input type="date" className={inputCls} value={batch.start} onChange={(e) => setBatch((x) => ({ ...x, start: e.target.value }))} />
            </Field>
          </div>
          <button type="button" className={btnPrimary} disabled={!batch.title.trim() || batch.total <= 0} onClick={addBatch}>
            <CalendarClock className="h-4 w-4" /> 生成 {batch.months} 次
          </button>
        </div>
      </div>

      {b.done.length > 0 && (
        <div>
          <button type="button" className={btnGhost} onClick={() => setShowDone((v) => !v)}>
            {showDone ? "收起" : "显示"}已完成 / 跳过({b.done.length})
          </button>
          {showDone && <div className="mt-2">{section("已完成 / 跳过", b.done.slice(0, 50))}</div>}
        </div>
      )}
    </div>
  );
}

// ── 设置 ────────────────────────────────────────────────────────────────────

function SettingsPanel({ plan, update }: { plan: PlanDoc; update: Updater }) {
  const s = plan.settings;
  const [importText, setImportText] = useState("");
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const set = (patch: Partial<PlanDoc["settings"]>) => update((p) => ({ ...p, settings: { ...p.settings, ...patch } }));

  const doImport = (text: string) => {
    try {
      const raw = JSON.parse(text);
      const next = normalizePlan(raw);
      if (!window.confirm(`导入 ${next.holdings.length} 项持仓、${next.actions.length} 项行动、${next.notes.length} 条笔记,会替换当前计划。继续?`)) return;
      update(() => next);
      setImportMsg(`已导入 ${next.holdings.length} 项持仓。`);
      setImportText("");
    } catch {
      setImportMsg("不是有效的 JSON。");
    }
  };
  const doExport = () => {
    const blob = new Blob([JSON.stringify(plan, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `investment-plan-${ymd(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className={cn(card, "space-y-4")}>
        <p className="text-sm font-medium">财务目标</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="年生活开支(万)">
            <NumInput value={s.annualExpense} scale={10_000} onCommit={(v) => set({ annualExpense: v })} />
          </Field>
          <Field label="每月新增投资(万)">
            <NumInput value={s.monthlyInvest} scale={10_000} onCommit={(v) => set({ monthlyInvest: v })} />
          </Field>
          <Field label="安全提取率(%)" hint="财务自由线 = 年开支 ÷ 提取率">
            <NumInput value={s.withdrawalRate} scale={0.01} onCommit={(v) => set({ withdrawalRate: v })} />
          </Field>
          <Field label="生活费桶覆盖(年)">
            <NumInput value={s.reserveYears} digits={1} onCommit={(v) => set({ reserveYears: v })} />
          </Field>
          <Field label="最大可承受亏损(%)">
            <NumInput value={s.maxDrawdown} scale={0.01} onCommit={(v) => set({ maxDrawdown: v })} />
          </Field>
          <Field label="单只股票上限(%)">
            <NumInput value={s.singleStockMax} scale={0.01} onCommit={(v) => set({ singleStockMax: v })} />
          </Field>
          <Field label="调仓默认分几个月">
            <NumInput value={s.batchMonths} digits={0} onCommit={(v) => set({ batchMonths: Math.max(1, Math.round(v)) })} />
          </Field>
        </div>
      </div>

      <div className={cn(card, "space-y-4")}>
        <p className="text-sm font-medium">目标配置(占总资产 %)</p>
        <div className="space-y-3">
          {SLEEVES.map((sl) => (
            <div key={sl.key} className="grid grid-cols-[1fr_6rem_6rem] items-end gap-2">
              <div>
                <p className="text-sm">{sl.label}</p>
                <p className="text-[11px] text-muted-foreground">{sl.hint}</p>
              </div>
              <Field label="下限">
                <NumInput value={s.targets[sl.key].min} scale={0.01} digits={1} onCommit={(v) => set({ targets: { ...s.targets, [sl.key]: { ...s.targets[sl.key], min: v } } })} />
              </Field>
              <Field label="上限">
                <NumInput value={s.targets[sl.key].max} scale={0.01} digits={1} onCommit={(v) => set({ targets: { ...s.targets, [sl.key]: { ...s.targets[sl.key], max: v } } })} />
              </Field>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className={cn(card, "space-y-3")}>
          <p className="text-sm font-medium">汇率(1 单位 = 人民币)</p>
          <div className="grid grid-cols-3 gap-2">
            {(["HKD", "EUR", "USD"] as const).map((c) => (
              <Field key={c} label={c}>
                <NumInput value={s.fx[c]} digits={4} onCommit={(v) => set({ fx: { ...s.fx, [c]: v } })} />
              </Field>
            ))}
          </div>
        </div>
        <div className={cn(card, "space-y-3")}>
          <p className="text-sm font-medium">压力测试跌幅(%)</p>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["cn_equity", "中国港股指数"],
                ["global_equity", "全球股票"],
                ["single", "单只股票"],
                ["bond", "债券"],
              ] as const
            ).map(([k, label]) => (
              <Field key={k} label={label}>
                <NumInput value={s.shocks[k]} scale={0.01} digits={1} onCommit={(v) => set({ shocks: { ...s.shocks, [k]: -Math.abs(v) } })} />
              </Field>
            ))}
          </div>
        </div>
      </div>

      <div className={cn(card, "space-y-3")}>
        <p className="text-sm font-medium">导入 / 导出</p>
        <p className="text-xs text-muted-foreground">整份计划(持仓、参数、行动、笔记)存成一个 JSON。导入会替换当前计划,建议先导出备份。</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={cn(btnGhost, "border px-3 py-2")} onClick={doExport}>
            <Download className="h-3.5 w-3.5" /> 导出 JSON
          </button>
          <label className={cn(btnGhost, "cursor-pointer border px-3 py-2")}>
            <Upload className="h-3.5 w-3.5" /> 从文件导入
            <input
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) f.text().then(doImport);
                e.target.value = "";
              }}
            />
          </label>
        </div>
        <textarea className={cn(inputCls, "min-h-[80px] font-mono text-xs")} value={importText} onChange={(e) => setImportText(e.target.value)} placeholder="或者把 JSON 粘贴到这里" />
        <button type="button" className={btnPrimary} disabled={!importText.trim()} onClick={() => doImport(importText)}>
          导入粘贴的内容
        </button>
        {importMsg && <p className="text-xs text-muted-foreground">{importMsg}</p>}
      </div>
    </div>
  );
}

// ── 页面 ────────────────────────────────────────────────────────────────────

type Updater = (fn: (p: PlanDoc) => PlanDoc) => void;

const TABS = [
  { key: "overview", label: "总览", icon: PieChart },
  { key: "holdings", label: "持仓", icon: Wallet },
  { key: "advice", label: "建议", icon: Lightbulb },
  { key: "actions", label: "行动", icon: ClipboardList },
  // 单只股票的建仓契约。和上面四个是两件事:那边管整体该长什么样,
  // 这里管某一笔具体怎么买、什么时候认错。
  { key: "costs", label: "成本", icon: Coins },
  { key: "commitment", label: "建仓计划", icon: Target },
  { key: "settings", label: "设置", icon: Settings2 },
] as const;
type Tab = (typeof TABS)[number]["key"];

const SAVE_LABEL: Record<SaveState, string> = {
  loading: "读取中…",
  saving: "保存中…",
  saved: "已保存到本机",
  offline: "后端未连接,改动只存在这个浏览器",
};

export function Plan() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab");
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : "overview";
  const { plan, update, state } = usePlan();
  const today = ymd(new Date());
  const sum = useMemo(() => summarize(plan), [plan]);
  const advice = useMemo(() => buildSuggestions(plan, today, sum), [plan, today, sum]);
  const pending = bucketActions(plan.actions, today);
  const dueCount = pending.overdue.length + pending.thisMonth.length;

  const goTab = (t: Tab) => {
    const next = new URLSearchParams(params);
    if (t === "overview") next.delete("tab");
    else next.set("tab", t);
    setParams(next, { replace: true });
  };
  const onDone = (id: string) => update((p) => ({ ...p, actions: completeAction(p.actions, id, today) }));

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-7 sm:px-6 sm:py-9">
      <div className="flex items-start gap-4">
        <div className="mt-1 grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/10">
          <Wallet className="h-5 w-5" strokeWidth={1.8} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="page-kicker">Investment plan</p>
          <h1 className="mt-1.5 text-[30px] font-semibold leading-tight tracking-[-0.035em] sm:text-[32px]">投资计划</h1>
          <p className="mt-2 text-sm text-muted-foreground">记下全部持仓,对照目标配置,把调仓拆成每个月要做的事。</p>
        </div>
        <span className={cn("hidden shrink-0 text-[11px] sm:block", state === "offline" ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground")}>
          {SAVE_LABEL[state]}
        </span>
      </div>

      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div role="tablist" aria-label="投资计划栏目" className="inline-flex rounded-lg border bg-muted/30 p-1">
          {TABS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => goTab(key)}
              className={cn(
                "inline-flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-sm transition-colors sm:px-4",
                tab === key ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4" />
              {label}
              {key === "actions" && dueCount > 0 && (
                <span className="grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-semibold leading-none text-white">
                  {dueCount}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
      {state === "offline" && <p className="text-xs text-amber-600 dark:text-amber-400 sm:hidden">{SAVE_LABEL.offline}</p>}

      {tab === "overview" && (
        <>
          <OverviewPanel plan={plan} sum={sum} advice={advice} today={today} onDone={onDone} goTab={goTab} />
          {/* 上面那个压力测试用的是你设的假设跌幅;这个用真实行情,说的是实际发生过什么。 */}
          <RealPriceHistory />
        </>
      )}
      {tab === "holdings" && <HoldingsPanel plan={plan} sum={sum} update={update} today={today} />}
      {tab === "advice" && <AdvicePanel plan={plan} advice={advice} update={update} today={today} />}
      {tab === "actions" && <ActionsPanel plan={plan} update={update} today={today} />}
      {tab === "costs" && <Costs />}
      {tab === "commitment" && <Commitment />}
      {tab === "settings" && <SettingsPanel plan={plan} update={update} />}
    </div>
  );
}
