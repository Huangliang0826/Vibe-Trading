/** 目标可达性。
 *
 *  这一屏刻意不给"预期收益"。单只股票的未来回报没人算得准,给一个数字只会
 *  让它看起来有根据。所以把问题倒过来:你的目标隐含多少年化,这只股票历史上
 *  有多少比例的窗口真的达到过,路上要忍多深、多久的回撤。
 *
 *  不好看的数字一律照常显示——这一屏的价值正在于它可能劝退你。
 */
import { AlertTriangle, TrendingDown } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PlanFeasibility } from "@/lib/api";

const pct = (v: number | null | undefined, digits = 1) =>
  v === null || v === undefined ? "—" : `${(v * 100).toFixed(digits)}%`;

function Stat({ label, value, tone }: { label: string; value: string; tone?: "warn" | "bad" }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-1 text-xl font-semibold tabular-nums",
          tone === "warn" && "text-amber-600 dark:text-amber-500",
          tone === "bad" && "text-destructive",
        )}
      >
        {value}
      </p>
    </div>
  );
}

export function Feasibility({ data }: { data: PlanFeasibility }) {
  const { windows: w, drawdowns: d } = data;
  // 一半的历史窗口都达不到,就值得在措辞上说重一点。
  const demanding = w.hit_rate !== null && w.hit_rate < 0.5;

  return (
    <div className="space-y-5">
      <div className="space-y-3 rounded-2xl border bg-card p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[15px] font-medium">这个目标有多苛刻</h2>
          <span className="text-xs text-muted-foreground">
            历史 {data.history.from} → {data.history.to}({data.history.years_available} 年)
          </span>
        </div>

        <p className="text-sm leading-relaxed text-muted-foreground">
          {data.years} 年变成 {data.target_multiple} 倍,隐含年化{" "}
          <span className="font-semibold text-foreground">{pct(data.required_cagr)}</span>。
          分批买入会让这个数字更高——后面投进去的钱持有时间更短。
        </p>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat
            label="历史达标比例"
            value={w.enough ? pct(w.hit_rate, 0) : "样本不足"}
            tone={demanding ? "warn" : undefined}
          />
          <Stat label="窗口中位年化" value={pct(w.median)} />
          <Stat label="最差窗口" value={pct(w.worst)} tone="bad" />
          <Stat label="最好窗口" value={pct(w.best)} />
        </div>

        {w.enough ? (
          <p className="text-sm leading-relaxed">
            过去所有滚动 {data.years} 年窗口里,
            <span className="font-semibold"> 只有 {pct(w.hit_rate, 0)} </span>
            达到过 {pct(data.required_cagr)}。四分位区间 {pct(w.p25)} ~ {pct(w.p75)}。
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            历史不足以切出足够多的 {data.years} 年窗口({w.count} 个),比例算出来也没有意义。
          </p>
        )}
      </div>

      <div className="space-y-3 rounded-2xl border bg-card p-5">
        <div className="flex items-center gap-2">
          <TrendingDown className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-[15px] font-medium">路上要忍什么</h2>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={`>${Math.round(d.threshold * 100)}% 回撤次数`} value={`${d.count} 次`} />
          <Stat label="中位深度" value={pct(d.median_depth, 0)} />
          <Stat label="最深" value={pct(d.worst_depth, 0)} tone="bad" />
          <Stat
            label="中位回本"
            value={d.median_recovery_days === null ? "—" : `${Math.round(d.median_recovery_days)} 天`}
          />
        </div>

        {d.unrecovered > 0 && (
          <p className="text-sm text-amber-600 dark:text-amber-500">
            其中 {d.unrecovered} 次至今没有回到当初的高点。
          </p>
        )}
        {d.longest_recovery_days !== null && (
          <p className="text-sm text-muted-foreground">
            最长的一次花了 {d.longest_recovery_days} 天才回本。计划能不能执行下去,多半取决于
            这段时间你拿不拿得住。
          </p>
        )}
      </div>

      {/* 口径跟着数字一起出现,否则它很容易被当成预测读。 */}
      <p className="flex items-start gap-2 rounded-xl border border-dashed p-4 text-sm leading-relaxed text-muted-foreground">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        {data.disclaimer}
      </p>
    </div>
  );
}
