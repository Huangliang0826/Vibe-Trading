/** 我的持仓。
 *
 *  这一屏存在的理由很具体:计划 tab 原本知道"你要投多少钱",却不知道
 *  "这是你全部身家的百分之几"。而后面那个比例,才决定了同一次回撤是学费
 *  还是灾难。
 *
 *  它只做记录、聚合和还原历史,**不给建议**。看到集中度之后怎么办,是你的事。
 */
import { useEffect, useState } from "react";
import { AlertTriangle, Layers, Loader2, TrendingDown, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { api, type Holdings as HoldingsData, type HoldingsStress } from "@/lib/api";

const wan = (v: number) => `${(v / 10_000).toLocaleString("zh-CN", {
  maximumFractionDigits: 1,
})} 万`;
const pct = (v: number | null | undefined, d = 1) =>
  v === null || v === undefined ? "—" : `${(v * 100).toFixed(d)}%`;

function Bar({ weight, defensive }: { weight: number; defensive: boolean }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div
        className={cn("h-full rounded-full",
          defensive ? "bg-muted-foreground/40" : "bg-primary")}
        style={{ width: `${Math.max(weight * 100, 0.6)}%` }}
      />
    </div>
  );
}

export function Holdings() {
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

  const e = data.exposure;

  return (
    <div className="space-y-5">
      <div className="space-y-4 rounded-2xl border bg-card p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-[15px] font-medium">我的持仓</h2>
          </div>
          <span className="text-xs text-muted-foreground">
            {data.positions.length} 项 · 截至 {data.as_of}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {[
            { label: "总资产", value: wan(data.total) },
            { label: "会大幅波动的部分", value: pct(e.risky_weight, 0) },
            { label: "前三大方向合计", value: pct(e.top3_weight, 0) },
          ].map((row) => (
            <div key={row.label} className="rounded-xl border p-4">
              <p className="text-xs text-muted-foreground">{row.label}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{row.value}</p>
            </div>
          ))}
        </div>

        <ul className="space-y-2.5">
          {data.directions.map((d) => (
            <li key={d.direction} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className={cn("truncate",
                    d.weight >= 0.1 && !d.defensive && "font-medium")}>
                    {d.direction}
                  </span>
                  {d.count > 1 && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {d.count} 项 · {d.platforms.length} 个平台
                    </span>
                  )}
                </span>
                <span className="shrink-0 tabular-nums">
                  <span className="font-medium">{pct(d.weight)}</span>
                  <span className="ml-2 text-muted-foreground">{wan(d.value)}</span>
                  {d.pnl !== null && (
                    <span className={cn("ml-2",
                      d.pnl < 0 ? "text-destructive" : "text-primary")}>
                      {d.pnl > 0 ? "+" : ""}{wan(d.pnl)}
                    </span>
                  )}
                </span>
              </div>
              <Bar weight={d.weight} defensive={d.defensive} />
            </li>
          ))}
        </ul>

        {data.note && (
          <p className="text-xs leading-relaxed text-muted-foreground">{data.note}</p>
        )}
      </div>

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

      <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
        <Layers className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          按<span className="font-medium text-foreground">投资方向</span>合并,不按产品。
          四只不同公司的恒生科技基金在不同平台上是四行,在风险上是同一个赌注——
          分开看会把集中度看小。
        </span>
      </p>
    </div>
  );
}
