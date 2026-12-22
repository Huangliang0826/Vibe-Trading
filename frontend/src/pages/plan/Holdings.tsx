/** 这个配比历史上经历过什么。
 *
 *  总览里那个压力测试用的是**你自己设的假设跌幅**(中国股 -45%、全球股 -30%
 *  之类),回答"如果这样会怎样"。这一屏不同:它把你今天的权重套到**真实行情**
 *  上,回答"实际发生过什么"。
 *
 *  两个都要,因为它们会答出不同的数,而差在哪里本身就是信息。
 *
 *  必须说清楚的是:用的是今天的权重,不是你当年真实的仓位,所以它不是你的
 *  历史账单;区间也受最短的那个标的限制。
 */
import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, TrendingDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { api, type Holdings as HoldingsData, type HoldingsStress } from "@/lib/api";

const pct = (v: number | null | undefined, d = 1) =>
  v === null || v === undefined ? "—" : `${(v * 100).toFixed(d)}%`;

export function RealPriceHistory() {
  const [data, setData] = useState<HoldingsData | null>(null);
  const [stress, setStress] = useState<HoldingsStress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stressError, setStressError] = useState<string | null>(null);

  useEffect(() => {
    api.getHoldings().then(setData).catch((e) =>
      setError(e instanceof Error ? e.message : "读取持仓失败"));
    // 这一步要抓十来个标的的行情,慢,所以和上面分开加载。
    api.getHoldingsStress(0.5).then(setStress).catch((e) =>
      setStressError(e instanceof Error ? e.message : "取行情失败"));
  }, []);

  if (error) {
    return (
      <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
        {error}
      </p>
    );
  }
  if (!data) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />读取持仓…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* ── 按当前权重还原的历史 ───────────────────────────────────── */}
      <div className="space-y-4 rounded-2xl border bg-card p-5">
        <div className="flex items-center gap-2">
          <TrendingDown className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-[15px] font-medium">这个配比历史上经历过什么</h2>
        </div>

        {stressError && (
          <p className="text-sm text-muted-foreground">取不到行情:{stressError}</p>
        )}
        {!stress && !stressError && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />正在用真实行情还原…
          </div>
        )}

        {stress && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border p-4">
                <p className="text-xs text-muted-foreground">最深的一次</p>
                <p className="mt-1 text-xl font-semibold tabular-nums text-destructive">
                  {pct(stress.worst_drawdown)}
                </p>
              </div>
              <div className="rounded-xl border p-4">
                <p className="text-xs text-muted-foreground">当前距高点</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">
                  {pct(stress.current_drawdown)}
                </p>
              </div>
              {stress.used_tolerance !== undefined && (
                <div className="rounded-xl border p-4">
                  <p className="text-xs text-muted-foreground">
                    用掉你 {pct(stress.tolerance, 0)} 承受线的
                  </p>
                  <p className={cn("mt-1 text-xl font-semibold tabular-nums",
                    stress.used_tolerance > 0.6 && "text-amber-600 dark:text-amber-500")}>
                    {pct(stress.used_tolerance, 0)}
                  </p>
                </div>
              )}
            </div>

            <ul className="space-y-1.5">
              {stress.drawdowns.map((d) => (
                <li key={d.peak_date} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="tabular-nums text-muted-foreground">
                    {d.peak_date} → {d.trough_date}
                  </span>
                  <span className="tabular-nums">
                    <span className="font-medium text-destructive">{pct(d.depth)}</span>
                    <span className="ml-2 text-muted-foreground">
                      {d.recovery_days === null
                        ? "至今未回本"
                        : `${d.recovery_days} 天回本`}
                    </span>
                  </span>
                </li>
              ))}
            </ul>

            <div className="space-y-2 border-t pt-4">
              <p className="text-xs text-muted-foreground">
                如果各个方向各自重演它历史上最深的一次,分别会把总资产拖下去多少:
              </p>
              <ul className="space-y-1">
                {stress.per_direction.slice(0, 4).map((d) => (
                  <li key={d.direction} className="flex items-baseline justify-between gap-3 text-sm">
                    <span>{d.direction}</span>
                    <span className="tabular-nums text-muted-foreground">
                      权重 {pct(d.weight, 0)} · 自身最深 {pct(d.own_worst, 0)} →
                      <span className="ml-1 font-medium text-foreground">
                        {pct(d.contribution, 0)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* 口径跟着数字走,否则它很容易被当成"我的历史收益"读。 */}
            <p className="flex items-start gap-2 rounded-xl border border-dashed p-4 text-xs leading-relaxed text-muted-foreground">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {stress.disclaimer}
                {" "}区间 {stress.window.from} → {stress.window.to},
                跟踪了 {pct(stress.window.tracked_weight, 0)} 的仓位;
                其余按不波动处理
                {stress.window.missing.length > 0 && (
                  <>(含 {stress.window.missing.map((m) => m.direction).join("、")})</>
                )}。
              </span>
            </p>
          </>
        )}
      </div>

    </div>
  );
}
