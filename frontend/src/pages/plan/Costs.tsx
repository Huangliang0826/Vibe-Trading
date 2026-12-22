/** 成本账本:你每年被扣掉多少。
 *
 *  这是整个项目里唯一确定的「收益」。归因闸门从来没放行过一个策略,因为超额
 *  收益扣掉成本后基本为零;而成本本身是确定的、每年复利的、并且完全可控。
 *  省下 0.5%/年就是实实在在的 0.5%/年。
 *
 *  两块分开显示,因为量级差很多:持有成本从净值里按天扣,你永远看不到一笔
 *  扣款,却通常是交易成本的几十倍;交易成本写在对账单上,但很少有人加总过。
 */
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle, Coins, FileUp, Info, Loader2, Receipt, Scissors,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api, type HoldingCosts, type TradeCosts } from "@/lib/api";

const yuan = (v: number) =>
  `¥${Math.round(v).toLocaleString("zh-CN")}`;
const wan = (v: number) => `${(v / 10_000).toFixed(1)} 万`;
const pct = (v: number | undefined | null, d = 2) =>
  v === null || v === undefined ? "—" : `${(v * 100).toFixed(d)}%`;

function Stat({ label, value, hint, tone }: {
  label: string; value: string; hint?: string; tone?: "warn";
}) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-xl font-semibold tabular-nums",
        tone === "warn" && "text-amber-600 dark:text-amber-500")}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Costs() {
  const [held, setHeld] = useState<HoldingCosts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [trades, setTrades] = useState<TradeCosts | null>(null);
  const [tradeError, setTradeError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.getHoldingCosts().then(setHeld).catch((e) =>
      setError(e instanceof Error ? e.message : "读取失败"));
  }, []);

  const onPick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setTradeError(null);
    try {
      setTrades(await api.analyseTradeCosts(file));
    } catch (e) {
      setTradeError(e instanceof Error ? e.message : "解析失败");
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">{error}</p>;
  }
  if (!held) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />计算中…
      </div>
    );
  }

  const cc = held.c_class;
  const combined = held.annual_drag + (trades?.annual_drag ?? 0);

  return (
    <div className="space-y-6">
      <p className="text-sm leading-relaxed text-muted-foreground">
        这是唯一确定的收益。省下 0.5%/年就是实实在在的 0.5%/年,
        不需要任何人判断对错——这比任何「策略」的把握都大。
      </p>

      {/* ── 持有成本 ──────────────────────────────────────────── */}
      <div className="space-y-4 rounded-2xl border bg-card p-5">
        <div className="flex items-center gap-2">
          <Coins className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-[15px] font-medium">持有成本</h2>
          <span className="text-xs text-muted-foreground">从净值里按天扣,对账单上看不到</span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat label="每年" value={yuan(held.annual_cost)} />
          <Stat label="占总资产" value={pct(held.annual_drag)}
                hint={trades?.annual_drag ? `加上交易成本 ${pct(combined)}` : undefined} />
          <Stat label="其中按类别估算的"
                value={pct(held.estimated_share, 0)}
                tone={held.estimated_share > 0.5 ? "warn" : undefined}
                hint="填入实际费率会更准" />
        </div>

        <ul className="space-y-1.5">
          {held.by_category.filter((b) => b.cost > 0).map((b) => (
            <li key={b.category} className="flex items-baseline justify-between gap-3 text-sm">
              <span>
                {b.category}
                <span className="ml-2 text-xs text-muted-foreground">{b.count} 项 · {wan(b.value)}</span>
              </span>
              <span className="tabular-nums">
                <span className="font-medium">{yuan(b.cost)}</span>
                <span className="ml-2 text-muted-foreground">
                  {pct(b.value > 0 ? b.cost / b.value : 0)}
                </span>
              </span>
            </li>
          ))}
        </ul>

        <div className="space-y-2 border-t pt-4">
          <p className="text-xs text-muted-foreground">单项最贵的几笔:</p>
          <ul className="space-y-1">
            {held.rows.filter((r) => r.cost > 0).slice(0, 6).map((r) => (
              <li key={r.id} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">
                  {r.name}
                  {r.c_class && (
                    <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-500">
                      C 类
                    </span>
                  )}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {pct(r.rate)} · <span className="font-medium text-foreground">{yuan(r.cost)}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        {/* 费率是估的就说是估的——一个"大约"不该看起来像账单。 */}
        <p className="flex items-start gap-2 rounded-xl border border-dashed p-3 text-xs leading-relaxed text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          费率按产品类别推断,用的是公开的行业区间,不是每只基金招募说明书里的
          实际数字。在「持仓」里给某一项填上真实费率,它就不再算作估算。
        </p>
      </div>

      {/* ── C 类换 A 类 ──────────────────────────────────────── */}
      {cc.count > 0 && (
        <div className="space-y-3 rounded-2xl border bg-card p-5">
          <div className="flex items-center gap-2">
            <Scissors className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-[15px] font-medium">
              {cc.count} 只 C 类,合计 {wan(cc.value)}
            </h2>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat label="换 A 类每年省" value={yuan(cc.annual_saving)} />
            <Stat label="一次性申购费" value={yuan(cc.switch_cost)} />
            <Stat label="多久回本"
                  value={cc.breakeven_years === null ? "—" : `${(cc.breakeven_years * 12).toFixed(0)} 个月`} />
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground">
            C 类免申购费、按年收销售服务费;A 类反过来。所以这不是「C 类不好」,
            而是<span className="font-medium text-foreground">你打算拿多久</span>——
            超过回本期,A 类就更便宜,而且差距逐年拉大。
          </p>
        </div>
      )}

      {/* ── 交易成本 ──────────────────────────────────────────── */}
      <div className="space-y-4 rounded-2xl border bg-card p-5">
        <div className="flex items-center gap-2">
          <Receipt className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-[15px] font-medium">交易成本</h2>
          <span className="text-xs text-muted-foreground">佣金、印花税、过户费</span>
        </div>

        <input
          ref={fileRef} type="file" accept=".csv,.xlsx,.xls" className="hidden"
          onChange={(e) => void onPick(e.target.files?.[0])}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-4 py-2.5 text-sm font-medium text-primary transition hover:bg-primary/15 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
          上传成交流水
        </button>
        <p className="text-xs text-muted-foreground">
          支持同花顺、东方财富、富途导出的 csv / xlsx。文件只在内存里过一道,
          算完即弃,不落盘。
        </p>

        {tradeError && <p className="text-sm text-destructive">{tradeError}</p>}

        {trades && !trades.empty && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="总费用" value={yuan(trades.fees ?? 0)} />
              <Stat label="平均费率" value={pct(trades.fee_rate, 3)} />
              <Stat label="每年" value={yuan(trades.annual_fees ?? 0)} />
              <Stat label="占总资产" value={pct(trades.annual_drag)} />
            </div>
            <p className="text-sm text-muted-foreground">
              {trades.trades} 笔 · {trades.from} → {trades.to} ·
              成交额 {wan(trades.turnover ?? 0)}
              {trades.annual_turnover_ratio !== undefined &&
                ` · 年换手率 ${pct(trades.annual_turnover_ratio, 0)}`}
            </p>
            {trades.not_covered && (
              <div className="space-y-1.5 rounded-xl border border-dashed p-4">
                <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <AlertTriangle className="h-3.5 w-3.5" />这张表没覆盖的:
                </p>
                <ul className="space-y-1 text-xs leading-relaxed text-muted-foreground">
                  {trades.not_covered.map((t) => <li key={t}>· {t}</li>)}
                </ul>
              </div>
            )}
          </>
        )}
        {trades?.empty && (
          <p className="text-sm text-muted-foreground">流水里没有有效成交记录。</p>
        )}
      </div>
    </div>
  );
}
