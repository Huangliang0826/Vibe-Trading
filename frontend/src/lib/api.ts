import { authHeaders, withAuthQuery } from "@/lib/apiAuth";

const BASE = "";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export const AUTH_REQUIRED_MESSAGE =
  "Remote API access requires an API key. Add it in Settings, or run the backend on localhost for local-only use.";

export function isAuthRequiredError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.status === 403);
}

async function errorFromResponse(res: Response): Promise<ApiError> {
  let detail = `HTTP ${res.status}`;
  try {
    const body = await res.json();
    detail = formatApiErrorDetail(body.detail || body.message || detail);
  } catch { /* ignore */ }
  if (res.status === 401 || res.status === 403) {
    detail = AUTH_REQUIRED_MESSAGE;
  }
  return new ApiError(detail, res.status);
}

function formatApiErrorDetail(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const record = item as Record<string, unknown>;
          const loc = Array.isArray(record.loc) ? record.loc.join(".") : "";
          const msg = typeof record.msg === "string" ? record.msg : JSON.stringify(record);
          return loc ? `${loc}: ${msg}` : msg;
        }
        return String(item);
      })
      .join("; ");
  }
  if (value && typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const { headers, ...rest } = options ?? {};
  const mergedHeaders: Record<string, string> = { "Content-Type": "application/json", ...authHeaders() };
  if (headers) {
    new Headers(headers).forEach((value, key) => {
      mergedHeaders[key] = value;
    });
  }
  const res = await fetch(`${BASE}${path}`, {
    ...rest,
    headers: mergedHeaders,
    // Live trading data — always bypass the browser HTTP cache so a stale or
    // empty response can never be replayed for a given URL.
    cache: "no-store",
  });
  if (!res.ok) {
    throw await errorFromResponse(res);
  }
  const text = await res.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    const preview = text.replace(/\s+/g, " ").slice(0, 160);
    if (/^\s*(?:<!doctype\s+html|<html\b)/i.test(text)) {
      throw new ApiError("后端 API 未连接，请运行 scripts/dev doctor 检查服务。", res.status);
    }
    throw new ApiError(`API returned a non-JSON response: ${preview || "empty response"}`, res.status);
  }
}

// ── 个人成长 ────────────────────────────────────────────────────────────────
// 每门语言共用一套练习引擎(检索练习 + 间隔重复 + 两选一测验),语言和分类都是
// 参数。「每天」没有计划:它的两项就是两门语言当天的测验目标。

export type PracticeGrade = "again" | "slow" | "instant";

export interface PracticeItem {
  id: string;
  /** 要练的那段外语 */
  frame: string;
  group: string;
  group_label: string;
  level: string;
  level_label: string;
  /** frame 句型 / oneliner 整句 / collocation 搭配 */
  track: string;
  track_label: string;
  lang: string;
  meaning: string;
  /** 中文情境提示——练习时只给这个,外语要自己产出 */
  cue: string;
  /** 例句及其中文翻译。零基础的语言必须给翻译,会的语言 meaning 为空串。 */
  examples: { text: string; meaning: string }[];
  status?: "new" | "review";
  box?: number;
  favorite?: boolean;
}

export interface PracticeStats {
  lang: string;
  track: string;
  total: number;
  started: number;
  tested: number;
  accuracy: number | null;
  favorites: number;
  automatic: number;
  due_today: number;
  reviewed_today: number;
}

export interface DailyProgress {
  lang: string;
  goal: number;
  correct: number;
  answered: number;
  done: boolean;
}

export interface PracticeTrack {
  key: string;
  label: string;
  total: number;
}

export interface PracticeLanguage {
  key: string;
  label: string;
  goal: number;
  tracks: PracticeTrack[];
}

export interface PracticeState {
  today: string;
  lang: string;
  track: string;
  languages: PracticeLanguage[];
  tracks: PracticeTrack[];
  session: PracticeItem[];
  stats: PracticeStats;
  today_progress: DailyProgress;
  level: GrowthLevel;
  favorites: {
    id: string; frame: string; meaning: string;
    group_label: string; level_label: string;
  }[];
  fast_ms: number;
  groups: { key: string; label: string }[];
  levels: { key: string; label: string; total: number }[];
}

export interface PracticeQuestion {
  answer_id: string;
  /** 主问句:答案的中文释义,在整份清单里唯一,所以每题恰好一个正确答案 */
  meaning: string;
  cue: string;
  group_label: string;
  level_label: string;
  options: { id: string; frame: string; meaning: string }[];
}

export interface PracticeAnswerResult {
  correct: boolean;
  grade: PracticeGrade;
  /** 这一下换来了什么:进了第几盒、是否升盒、是否刚刚推到最后一盒 */
  box: number;
  box_up: boolean;
  just_mastered: boolean;
  stats: PracticeStats;
  today_progress: DailyProgress;
}

export interface GrowthCalendarDay {
  date: string;
  langs: Record<string, boolean>;
  state: "full" | "partial" | "none";
}

export interface GrowthSummary {
  /** 至少练了一门的天数 */
  active_days: number;
  /** 两门都达标的天数 */
  full_days: number;
  streak: number;
  best_streak: number;
}

export interface GrowthLevel {
  level: number;
  label: string;
  mastered: number;
  next_at: number | null;
  next_label: string | null;
  to_next: number;
  percent: number;
}

export interface GrowthAchievement {
  key: string;
  label: string;
  detail: string;
  icon: string;
  target: number;
  value: number;
  unlocked: boolean;
  percent: number;
}

export interface GrowthRewards {
  level: GrowthLevel;
  achievements: GrowthAchievement[];
  unlocked: number;
  total: number;
}

export interface GrowthState {
  today: string;
  rewards: GrowthRewards;
  languages: (DailyProgress & { key: string; label: string })[];
  done_today: number;
  lang_count: number;
  streak: number;
  calendar: GrowthCalendarDay[];
  summary: GrowthSummary;
}

// ── 投资计划 ────────────────────────────────────────────────────────────────
// 这里不产出收益预测。可达性回答的是"目标隐含多少年化、历史上多少比例的窗口
// 达到过、路上要忍多深多久的回撤",全部来自真实行情。

export interface PlanFeasibility {
  symbol: string;
  market: string;
  latest_price: number;
  /** 目标倍数反推出的年化,不是预测值 */
  required_cagr: number;
  target_multiple: number;
  years: number;
  history: { from: string | null; to: string | null; years_available: number };
  windows: {
    count: number;
    /** 样本太少时为 false,此时 hit_rate 为 null */
    enough: boolean;
    hit_rate: number | null;
    median: number | null;
    worst: number | null;
    best: number | null;
    p25: number | null;
    p75: number | null;
  };
  drawdowns: {
    threshold: number;
    count: number;
    median_depth: number | null;
    worst_depth: number | null;
    median_recovery_days: number | null;
    longest_recovery_days: number | null;
    unrecovered: number;
    items: {
      peak_date: string; trough_date: string; depth: number;
      fall_days: number; recovery_days: number | null;
    }[];
  };
  /** 必须原样显示:它是这份数字的全部前提 */
  disclaimer: string;
  /** 从这只股票自己的历史推出来的默认值,每项都带出处 */
  suggestion: PlanSuggestion;
}

/** 默认值 + 它的出处。看得见出处,才知道该不该改它。 */
export interface Suggested<T> {
  value: T;
  reason: string;
}

export interface PlanSuggestion {
  months: Suggested<number>;
  price_below: Suggested<number> & {
    /** 现价距历史高点的跌幅 */
    from_peak: number;
    /** 已经比历史中位回撤还深——这批钱现在就能用,不必再等 */
    already_deeper: boolean;
  };
  split: { calendar: number; price: number; signal: number; reason: string };
  /** 含大回撤的历史窗口占比;样本不足时为 null */
  drawdown_window_rate: number | null;
  threshold: number;
  take_profit: { text: string; reason: string };
  falsifiers: { text: string; reason: string }[];
}

/** 真实持仓。聚合单位是**投资方向**而不是产品——四只不同公司的恒生科技
 *  基金在风险上是同一个赌注,按产品看会把集中度看小。 */
export interface HoldingDirection {
  direction: string;
  value: number;
  weight: number;
  pnl: number | null;
  count: number;
  platforms: string[];
  proxy: string;
  /** 现金、债券、逆回购——不该被当成股票去算回撤 */
  defensive: boolean;
}

export interface Holdings {
  as_of: string;
  note: string;
  total: number;
  positions: {
    name: string; direction: string; platform: string;
    value_cny: number; pnl_cny: number | null; kind: string;
  }[];
  directions: HoldingDirection[];
  exposure: {
    total: number;
    risky: number; risky_weight: number;
    defensive: number; defensive_weight: number;
    largest: HoldingDirection | null;
    top3_weight: number;
  };
}

/** 按当前权重还原的历史。不是预测,也不是你的真实历史账单。 */
export interface HoldingsStress {
  window: {
    from: string; to: string; days: number;
    tracked_weight: number; flat_weight: number;
    missing: { direction: string; weight: number; why?: string }[];
    components: { direction: string; weight: number; proxy: string }[];
  };
  worst_drawdown: number;
  current_drawdown: number;
  drawdowns: {
    peak_date: string; trough_date: string; depth: number;
    recovery_days: number | null;
  }[];
  per_direction: {
    direction: string; weight: number; proxy: string;
    own_worst: number;
    /** 该方向最深的时候,单它一项把总资产拖下去多少 */
    contribution: number;
  }[];
  tolerance: number | null;
  /** 历史最深的一次,用掉了你那条承受线的百分之多少 */
  used_tolerance?: number;
  disclaimer: string;
}

/** 持有成本:从净值里按天扣掉的那部分,对账单上看不到。 */
export interface HoldingCostRow {
  id: string; name: string; platform: string; theme: string;
  value: number; rate: number; cost: number;
  category: string; basis: string; c_class: boolean;
  /** 费率是推断的,还是用户填的实际值 */
  estimated: boolean;
}

export interface HoldingCosts {
  rows: HoldingCostRow[];
  by_category: { category: string; value: number; cost: number; count: number }[];
  total_value: number;
  annual_cost: number;
  /** 每年从总资产里扣掉百分之几 */
  annual_drag: number;
  estimated_cost: number;
  estimated_value: number;
  estimated_share: number;
  c_class: {
    count: number; value: number; annual_saving: number;
    switch_cost: number; breakeven_years: number | null;
    items: HoldingCostRow[];
  };
}

/** 交易成本:对账单上写明的那部分。要有成交流水才能算。 */
export interface TradeCosts {
  empty: boolean;
  trades: number;
  format?: string;
  from?: string; to?: string; years?: number;
  turnover?: number; fees?: number; fee_rate?: number; annual_fees?: number;
  annual_drag?: number; annual_turnover_ratio?: number;
  by_market?: { market: string; turnover: number; fees: number; count: number; fee_rate: number }[];
  by_year?: { year: string; turnover: number; fees: number; count: number; fee_rate: number }[];
  biggest?: { date: string; name: string; side: string; amount: number; fee: number }[];
  /** 这张表没覆盖什么——必须显示 */
  not_covered?: string[];
}

export interface PlanInstalment {
  index: number;
  due_date: string;
  amount: number;
}

export interface PlanTrigger {
  key: string;
  kind: string;
  label: string;
  amount: number;
  metric?: string;
  below?: number | null;
}

export interface PlanTriggerState {
  key: string;
  label: string;
  amount: number;
  /** met 已成立 / waiting 等待中 / manual 人工确认 / unknown 读数缺失 */
  state: "met" | "waiting" | "manual" | "unknown";
  reading: number | null;
  below?: number;
  metric?: string;
  distance_pct?: number | null;
}

export interface PlanInstruction {
  today: string;
  headline: {
    kind: "falsified" | "take_profit" | "trigger_met" | "instalment_due" | "hold";
    title: string;
    detail: string;
    items: string[];
  };
  due_instalments: { index: number; due_date: string; amount: number; overdue: boolean }[];
  triggers: PlanTriggerState[];
  stale_metrics: string[];
}

export interface PlanSummary {
  id: string;
  symbol: string;
  market: string;
  name: string;
  total_amount: number;
  years: number;
  created_at: string;
  status: string;
}

export interface Plan extends PlanSummary {
  target_multiple: number;
  start_date: string;
  thesis: string;
  instalments: PlanInstalment[];
  triggers: PlanTrigger[];
  falsifiers: string[];
  take_profits: string[];
  executed: { index: number; date: string; note: string }[];
  falsifier_flags: Record<string, { date: string; note: string }>;
  today: PlanInstruction;
  readings: Record<string, number>;
  price_error: string | null;
  invested: number;
  remaining: number;
  /** 这笔钱占全部身家多少。同样一次 -70%,压 5% 和压 50% 是两回事。 */
  share_of_assets: { total_assets: number; as_of: string; weight: number } | null;
}

export interface PlanTrancheSpec {
  kind: "calendar" | "price" | "signal";
  label: string;
  amount: number;
  months?: number;
  metric?: string;
  below?: number | null;
}

export interface UploadResult {
  status: string;
  file_path: string;
  filename: string;
}

async function uploadFile(file: File): Promise<UploadResult> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${BASE}/upload`, { method: "POST", headers: authHeaders(), body: form });
  if (!res.ok) {
    throw await errorFromResponse(res);
  }
  return res.json();
}

/** 成交流水上传。
 *
 *  不走 ``request``:那里固定设 Content-Type: application/json,会盖掉
 *  FormData 自带的 multipart 边界,后端就收不到文件了。 */
async function analyseTradeCosts(file: File): Promise<TradeCosts> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${BASE}/plan/costs/trades`, {
    method: "POST", headers: authHeaders(), body: form,
  });
  if (!res.ok) {
    throw await errorFromResponse(res);
  }
  return res.json();
}

function appendQueryParam(url: string, key: string, value: string): string {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
}

export interface GeneratedQuiz {
  type: "choice" | "judge" | "scenario";
  question: string;
  options: string[];
  answer: number;
  explanation: string;
  ai_generated: boolean;
}

export interface GeneratedCard {
  type: "concept" | "story" | "pitfall";
  difficulty: number;
  title: string;
  core: string;
  example?: string | null;
  pitfall?: string | null;
  quiz: GeneratedQuiz;
}

export interface TradingSnapshot {
  profile_id: string;
  connected: boolean;
  environment: string | null;
  is_paper: boolean | null;
  account: Record<string, unknown> | null;
  account_error?: string | null;
  positions: Record<string, unknown>[];
  positions_error?: string | null;
  open_orders: Record<string, unknown>[];
  orders_error?: string | null;
}

export interface PaperTickOrder {
  market: string; code: string; side: string; reason: string;
  notional: number | null; quantity: number | null;
}
export interface PaperTickExecuted extends PaperTickOrder {
  ok: boolean; order_status: string | null; error: string | null;
}
export interface PaperTickResult {
  as_of: string;
  dry_run: boolean;
  halted: boolean;
  planned: PaperTickOrder[];
  executed: PaperTickExecuted[];
  skipped: { code: string; reason: string }[];
  daily_count_before: number;
  daily_count_after: number;
  limit_max_trades_per_day: number;
  limit_max_order_notional: number;
  exposure: number;
  exposure_cap: number;
  entry_headroom: number;
  limit_max_total_exposure_pct: number;
  note: string;
}
export interface PaperTickState {
  status: "idle" | "running" | "done" | "error";
  dry_run: boolean | null;
  started_at: string | null;
  finished_at: string | null;
  result: PaperTickResult | null;
  error: string | null;
  already_running?: boolean;
}
export interface ShortCandidate {
  market: string;
  code: string;
  name: string;
  last_close: number;
  expected_return_pct: number;
  downside_return_pct: number;
  upside_return_pct: number;
  band_width_pct: number;
  /** |expected| / band width — how much of the move is signal vs cone noise. */
  signal_to_band: number;
  strategy_flat: boolean;
  strategy_label: string;
  horizon_days: number;
}
export interface ShortCandidatesResponse {
  as_of: string;
  evaluated: number;
  candidates: ShortCandidate[];
  skipped: { code: string; reason: string }[];
}

export interface PaperScheduleState {
  enabled: boolean;
  last_run_date: string | null;
  run_after_et: string;
}
export interface PaperAction {
  as_of: string;
  code: string;
  side: string;
  reason: string;
  notional: number | null;
  quantity: number | null;
  ok: boolean;
  order_id?: string | null;
  order_status: string | null;
  /** Settled fill data, backfilled after the order clears. */
  filled_qty?: string | number | null;
  filled_avg_price?: number | null;
  error: string | null;
}

export const api = {
  uploadFile,
  listRuns: () => request<RunListItem[]>("/runs"),
  getRun: (id: string) => request<RunData>(`/runs/${id}`),
  getRunCode: (id: string) => request<Record<string, string>>(`/runs/${id}/code`),
  getRunPine: (id: string) => request<PineScriptResult>(`/runs/${id}/pine`),
  listSessions: () => request<SessionItem[]>("/sessions"),
  createSession: (title?: string) => request<SessionItem>("/sessions", { method: "POST", body: JSON.stringify({ title: title || "" }) }),
  deleteSession: (sid: string) => request<{ status: string }>(`/sessions/${sid}`, { method: "DELETE" }),
  renameSession: (sid: string, title: string) => request<{ status: string }>(`/sessions/${sid}`, { method: "PATCH", body: JSON.stringify({ title }) }),
  sendMessage: (sid: string, content: string) => request<{ message_id: string; attempt_id: string }>(`/sessions/${sid}/messages`, { method: "POST", body: JSON.stringify({ content }) }),
  cancelSession: (sid: string) => request<{ status: string }>(`/sessions/${sid}/cancel`, { method: "POST" }),
  getSessionMessages: (sid: string) => request<MessageItem[]>(`/sessions/${sid}/messages`),
  createGoal: (sid: string, body: CreateGoalRequest) =>
    request<GoalSnapshot>(`/sessions/${sid}/goal`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getGoal: (sid: string) => request<GoalSnapshot>(`/sessions/${sid}/goal`),
  updateGoal: (sid: string, body: UpdateGoalRequest) =>
    request<UpdateGoalResponse>(`/sessions/${sid}/goal`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  addGoalEvidence: (sid: string, body: AddGoalEvidenceRequest) =>
    request<AddGoalEvidenceResponse>(`/sessions/${sid}/goal/evidence`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateGoalStatus: (sid: string, body: UpdateGoalStatusRequest) =>
    request<UpdateGoalStatusResponse>(`/sessions/${sid}/goal/status`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  sseUrl: (sid: string, options?: { replay?: "active" }) => {
    let url = withAuthQuery(`${BASE}/sessions/${sid}/events`);
    if (options?.replay) url = appendQueryParam(url, "replay", options.replay);
    return url;
  },

  // Swarm API
  listSwarmPresets: () => request<SwarmPreset[]>("/swarm/presets"),
  createSwarmRun: (preset_name: string, user_vars: Record<string, string>) =>
    request<{ id: string; status: string }>("/swarm/runs", {
      method: "POST",
      body: JSON.stringify({ preset_name, user_vars }),
    }),
  listSwarmRuns: () => request<SwarmRunSummary[]>("/swarm/runs"),
  getSwarmRun: (id: string) => request<Record<string, unknown>>(`/swarm/runs/${id}`),
  swarmSseUrl: (id: string) => withAuthQuery(`${BASE}/swarm/runs/${id}/events`),
  cancelSwarmRun: (id: string) =>
    request<{ status: string }>(`/swarm/runs/${id}/cancel`, { method: "POST" }),
  retrySwarmRun: (id: string) =>
    request<{ id: string; status: string; preset_name: string }>(`/swarm/runs/${id}/retry`, { method: "POST" }),
  getLLMSettings: () => request<LLMSettings>("/settings/llm"),
  updateLLMSettings: (settings: UpdateLLMSettingsRequest) =>
    request<LLMSettings>("/settings/llm", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  getDataSourceSettings: () => request<DataSourceSettings>("/settings/data-sources"),
  updateDataSourceSettings: (settings: UpdateDataSourceSettingsRequest) =>
    request<DataSourceSettings>("/settings/data-sources", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),

  // 投研分析
  createResearchAnalysisRun: (body: ResearchAnalysisCreate) =>
    request<ResearchAnalysisRun>("/research-analysis/runs", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getResearchAnalysisRun: (runId: string) =>
    request<ResearchAnalysisRun>(`/research-analysis/runs/${encodeURIComponent(runId)}`),
  listResearchAnalysisRuns: (params: ResearchAnalysisListParams = {}) => {
    const q = new URLSearchParams();
    if (params.symbol) q.set("symbol", params.symbol);
    if (params.market && params.market !== "all") q.set("market", params.market);
    if (params.rating && params.rating !== "all") q.set("rating", params.rating);
    if (params.query) q.set("query", params.query);
    if (params.date) q.set("date", params.date);
    if (params.limit) q.set("limit", String(params.limit));
    const qs = q.toString();
    return request<ResearchAnalysisList>(`/research-analysis/runs${qs ? `?${qs}` : ""}`);
  },
  deleteResearchAnalysisRun: (runId: string) =>
    request<{ status: string; run_id: string }>(`/research-analysis/runs/${encodeURIComponent(runId)}`, {
      method: "DELETE",
    }),

  // Live paper account (broker sandbox) — read-only monitoring snapshot
  getTradingSnapshot: (profileId = "alpaca-paper-trade") =>
    request<TradingSnapshot>(`/live/paper-snapshot?profile_id=${encodeURIComponent(profileId)}`),
  runPaperTick: (dryRun: boolean) =>
    request<PaperTickState>(`/live/paper-tick?dry_run=${dryRun}`, { method: "POST" }),
  getPaperTick: () => request<PaperTickState>("/live/paper-tick"),
  getIndicatorSummary: (body: {
    symbol: string; name: string; period: string; snapshot: unknown;
  }) => request<{ summary: string; model: string }>("/forecast/indicator-summary", {
    method: "POST", body: JSON.stringify(body),
  }),
  getShortCandidates: (limit = 5) =>
    request<ShortCandidatesResponse>(`/forecast/short-candidates?limit=${limit}`),
  getPaperSchedule: () => request<PaperScheduleState>("/live/paper-schedule"),
  setPaperSchedule: (enabled: boolean) =>
    request<PaperScheduleState>("/live/paper-schedule", { method: "POST", body: JSON.stringify({ enabled }) }),
  getPaperActions: (limit = 50) =>
    request<{ actions: PaperAction[] }>(`/live/paper-actions?limit=${limit}`),

  // 模拟盘 (Paper Trading)
  createPaperTradingRun: (body: PaperTradingCreate) =>
    request<PaperTradingRun>("/paper-trading/runs", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  listPaperTradingRuns: () =>
    request<PaperTradingList>("/paper-trading/runs"),
  comparePaperTradingExperiments: (runIds: string[]) =>
    request<PaperTradingExperimentComparison>(
      `/paper-trading/experiments/compare?run_ids=${encodeURIComponent(runIds.join(","))}`,
    ),
  getPaperTradingRun: (runId: string) =>
    request<PaperTradingRun>(`/paper-trading/runs/${encodeURIComponent(runId)}`),
  deletePaperTradingRun: (runId: string) =>
    request<{ status: string; run_id: string }>(`/paper-trading/runs/${encodeURIComponent(runId)}`, {
      method: "DELETE",
    }),
  robustOptimizePaperTrading: (body: RobustOptimizeRequest) =>
    request<RobustOptimizeResult>("/paper-trading/robust-optimize", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  backtestAssetPortfolio: (body: PortfolioBacktestRequest) =>
    request<PortfolioBacktestResult>("/asset-management/backtest", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  startAssetTracking: (body: PortfolioDefinition) =>
    request<TrackingPortfolio>("/asset-management/tracking", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getLatestAssetTracking: () =>
    request<TrackingPortfolio | null>("/asset-management/tracking/latest"),

  // Scanner API
  runScan: (universe = "sp500", top = 20) =>
    request<any>(`/scan/run?universe=${encodeURIComponent(universe)}&top=${top}`, {
      method: "POST",
    }),
  getScanLatest: (universe = "sp500") =>
    request<any>(`/scan/latest?universe=${encodeURIComponent(universe)}`),
  getScanDates: (universe = "sp500") =>
    request<{ dates: string[] }>(`/scan/dates?universe=${encodeURIComponent(universe)}`),
  getScanByDate: (asof: string, universe = "sp500") =>
    request<any>(`/scan/history/${asof}?universe=${encodeURIComponent(universe)}`),
  getScanTracking: (asof: string, universe = "sp500") =>
    request<any>(`/scan/tracking/${asof}?universe=${encodeURIComponent(universe)}`),
  getScanCalibration: (universe = "sp500") =>
    request<any>(`/scan/calibration?universe=${encodeURIComponent(universe)}`),
  getScanAccuracy: (universe = "sp500", provider?: string) =>
    request<ScanAccuracy>(`/scan/accuracy?universe=${encodeURIComponent(universe)}${provider ? `&provider=${encodeURIComponent(provider)}` : ""}`),
  getScanQuintile: (universe = "hstech", period = "2022-2025", rebalDays = 21, costBps = 30, refined = false) =>
    request<QuintileResponse>(`/scan/quintile?universe=${universe}&period=${period}&rebal_days=${rebalDays}&cost_bps=${costBps}&refined=${refined}`),
  getScanWalkforward: (universe = "hstech", period = "2022-2025", rebalDays = 21, costBps = 30) =>
    request<WalkForwardResponse>(`/scan/quintile/walkforward?universe=${universe}&period=${period}&rebal_days=${rebalDays}&cost_bps=${costBps}`),
  getScanPortfolio: (universe = "hkconnect", period = "2024-2026") =>
    request<ScanPortfolioResponse>(`/scan/quintile/portfolio?universe=${universe}&period=${period}`),

  // 量化学习 · AI 动态出题(DeepSeek 官方 API)
  generateQuiz: (body: {
    topic_title: string;
    title: string;
    core: string;
    example?: string;
    pitfall?: string;
    avoid_question?: string;
  }) =>
    request<GeneratedQuiz>("/learning/generate-quiz", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  // 批量出题:一次调用生成整组题,大幅降低等待
  generateQuizBatch: (body: {
    items: { id: string; topic_title: string; title: string; core: string; example?: string; pitfall?: string }[];
  }) =>
    request<{ results: { id: string; quiz: GeneratedQuiz }[] }>("/learning/generate-quiz-batch", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  generateCards: (body: {
    topic_id: string;
    topic_title: string;
    topic_subtitle?: string;
    existing_titles?: string[];
    count?: number;
  }) =>
    request<{ cards: GeneratedCard[] }>("/learning/generate-cards", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  // 跨设备同步:单用户共享的学习状态(进度 + AI 卡片)
  getLearningState: () => request<{ progress: unknown; extra: unknown }>("/learning/state"),
  putLearningState: (body: { progress: unknown; extra: unknown }) =>
    request<{ progress: unknown; extra: unknown }>("/learning/state", {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  // 个人成长:选项来自后端,避免前后端各存一份点选目录导致漂移
  getPlanFeasibility: (body: {
    symbol: string; market: string; target_multiple: number; years: number;
  }) => request<PlanFeasibility>("/plan/feasibility", {
    method: "POST", body: JSON.stringify(body),
  }),
  // 整份计划文档(持仓 / 参数 / 行动 / 笔记)。分析和建议在前端算,后端只存。
  getPlanState: () =>
    request<{ plan: unknown; updated_at: string | null }>("/plan/state"),
  putPlanState: (plan: unknown) =>
    request<{ plan: unknown; updated_at: string | null }>("/plan/state", {
      method: "PUT", body: JSON.stringify({ plan }),
    }),
  getHoldingCosts: () => request<HoldingCosts>("/plan/costs"),
  analyseTradeCosts,
  getHoldings: () => request<Holdings>("/plan/holdings"),
  getHoldingsStress: (tolerance = 0.5) =>
    request<HoldingsStress>(`/plan/holdings/stress?tolerance=${tolerance}`),
  listPlans: () => request<{ items: PlanSummary[] }>("/plan"),
  getPlan: (id: string) => request<Plan>(`/plan/${encodeURIComponent(id)}`),
  createPlan: (body: {
    symbol: string; market: string; name: string; total_amount: number;
    years: number; target_multiple: number; start_date: string; thesis: string;
    tranches: PlanTrancheSpec[]; falsifiers: string[]; take_profits: string[];
  }) => request<Plan>("/plan", { method: "POST", body: JSON.stringify(body) }),
  executePlanInstalment: (id: string, index: number, note = "") =>
    request<Plan>(`/plan/${encodeURIComponent(id)}/execute`, {
      method: "POST", body: JSON.stringify({ index, note }),
    }),
  undoPlanInstalment: (id: string, index: number) =>
    request<Plan>(`/plan/${encodeURIComponent(id)}/undo`, {
      method: "POST", body: JSON.stringify({ index }),
    }),
  flagPlanFalsifier: (id: string, key: string, flagged: boolean, note = "") =>
    request<Plan>(`/plan/${encodeURIComponent(id)}/falsifier`, {
      method: "POST", body: JSON.stringify({ key, flagged, note }),
    }),
  deletePlan: (id: string) =>
    request<{ ok: boolean }>(`/plan/${encodeURIComponent(id)}`, { method: "DELETE" }),

  getGrowthState: () => request<GrowthState>("/growth/state"),
  getPractice: (lang: string, track?: string) =>
    request<PracticeState>(`/growth/practice?lang=${lang}${track ? `&track=${track}` : ""}`),
  getPracticeCatalog: (lang: string, track: string) =>
    request<{
      groups: { key: string; label: string }[];
      levels: { key: string; label: string; total: number }[];
      patterns: PracticeItem[];
    }>(`/growth/practice/catalog?lang=${lang}&track=${track}`),
  // 学习页只记接触,不打分;打分一律走测验。
  markPracticeStudied: (pattern_id: string) =>
    request<PracticeState>("/growth/practice/studied", {
      method: "POST",
      body: JSON.stringify({ pattern_id }),
    }),
  setPracticeFavorite: (pattern_id: string, favorite: boolean) =>
    request<PracticeState>("/growth/practice/favorite", {
      method: "POST",
      body: JSON.stringify({ pattern_id, favorite }),
    }),
  getPracticeQuiz: (lang: string, track: string, count = 20) =>
    request<{
      questions: PracticeQuestion[];
      options_per_question: number;
      fast_ms: number;
      lang: string;
      track: string;
      stats: PracticeStats;
      today_progress: DailyProgress;
    }>(`/growth/practice/quiz?lang=${lang}&track=${track}&count=${count}`),
  answerPracticeQuiz: (pattern_id: string, chosen_id: string, elapsed_ms: number) =>
    request<PracticeAnswerResult>("/growth/practice/answer", {
      method: "POST",
      body: JSON.stringify({ pattern_id, chosen_id, elapsed_ms }),
    }),
  resetPractice: (lang: string, track: string) =>
    request<PracticeState>(`/growth/practice/reset?lang=${lang}&track=${track}`,
      { method: "POST" }),

  getNewsCenterDates: () => request<string[]>("/news-center/dates"),
  getNewsCenterArticles: (filters: NewsCenterFilters = {}) => {
    const params = new URLSearchParams();
    if (filters.date) params.set("date", filters.date);
    if (filters.sector) params.set("sector", filters.sector);
    if (filters.direction) params.set("direction", filters.direction);
    if (filters.query) params.set("query", filters.query);
    if (filters.symbol) params.set("symbol", filters.symbol);
    if (filters.watchlistOnly) params.set("watchlist_only", "true");
    if (filters.language) params.set("language", filters.language);
    return request<NewsCenterList>(`/news-center/articles?${params}`);
  },
  getNewsCenterDigest: (date: string, language: "zh" | "en" = "zh") =>
    request<NewsCenterDigest>(`/news-center/digest?date=${encodeURIComponent(date)}&language=${language}`),
  refreshNewsCenter: () => request<NewsCenterRefreshResult>("/news-center/refresh", { method: "POST" }),
  generateNewsAiDigest: (date: string, language: "zh" | "en" = "zh", force = false) =>
    request<NewsCenterDigest>(
      `/news-center/ai-digest?date=${encodeURIComponent(date)}&language=${language}${force ? "&force=true" : ""}`,
      { method: "POST" },
    ),

  // 行业研报库
  getIndustryReports: () =>
    request<IndustryReportsResponse>("/research/industry-reports"),

  // 恒生科技研报库
  getHSTechReports: () =>
    request<IndustryReportsResponse>("/research/hstech-reports"),

  // 恒生科技新闻
  getHSTechNews: (refresh = false) =>
    request<{ items: NewsItem[]; cached: boolean }>(`/hstech/news${refresh ? "?refresh=true" : ""}`),
  getHSTechNewsArchiveDates: () =>
    request<{ dates: string[] }>("/hstech/news/archive/dates"),
  getHSTechNewsArchive: (date: string) =>
    request<{ date: string; items: NewsItem[] }>(`/hstech/news/archive?date=${encodeURIComponent(date)}`),

  // 走势预测
  getForecast: (market: string, code: string, months = 6, context = 0, nocache = 0, displayHistory = -1) =>
    request<ForecastResponse>(`/forecast/${market}/${encodeURIComponent(code)}?months=${months}&context=${context}&display_history=${displayHistory}${nocache ? "&nocache=1" : ""}`),
  getForecastCalibration: (market: string, code: string, context = 0) =>
    request<CalibrationResponse>(`/forecast/${market}/${encodeURIComponent(code)}/calibration?context=${context}`),
  getForecastVolatility: (market: string, code: string, horizon = 63, nocache = false) =>
    request<VolatilityResponse>(`/forecast/${market}/${encodeURIComponent(code)}/volatility?horizon=${horizon}${nocache ? "&nocache=1" : ""}`),
  // costBps omitted → backend resolves the market's real per-side cost
  // (slippage + commission + stamp duty) from its global cost model.
  getForecastStrategy: (market: string, code: string, context = 0, costBps?: number) =>
    request<StrategyResponse>(`/forecast/${market}/${encodeURIComponent(code)}/strategy?context=${context}${costBps != null ? `&cost_bps=${costBps}` : ""}`),
  getStrategyRobustness: (codes: string, context = 0, costBps?: number) =>
    request<RobustnessResponse>(`/forecast/robustness?codes=${encodeURIComponent(codes)}&context=${context}${costBps != null ? `&cost_bps=${costBps}` : ""}`),
  getHSTechSmartT: (period = "ALL", refresh = false) =>
    request<SmartTResponse>(`/hstech/smart-t?period=${period}${refresh ? "&refresh=true" : ""}`),
  getHSTechBestPaperStrategy: (refresh = false, startDate = "2020-01-01") =>
    request<HSTechBestStrategyResponse>(`/hstech/best-paper-strategy?start_date=${startDate}${refresh ? "&refresh=true" : ""}`),
  getForecastBestPaperStrategy: (market: string, code: string, refresh = false, startDate = "2020-01-01", strategy = "") =>
    request<HSTechBestStrategyResponse>(`/forecast/${market}/${encodeURIComponent(code)}/best-paper-strategy?start_date=${startDate}${refresh ? "&refresh=true" : ""}${strategy ? `&strategy=${encodeURIComponent(strategy)}` : ""}`),

  // Alpha Zoo API
  listAlphas: (params: AlphaListParams = {}) => {
    const q = new URLSearchParams();
    if (params.zoo) q.set("zoo", params.zoo);
    if (params.theme) q.set("theme", params.theme);
    if (params.universe) q.set("universe", params.universe);
    if (params.limit !== undefined) q.set("limit", String(params.limit));
    const qs = q.toString();
    return request<AlphaListResponse>(`/alpha/list${qs ? `?${qs}` : ""}`);
  },
  getAlpha: (alphaId: string) =>
    request<AlphaDetailResponse>(`/alpha/${encodeURIComponent(alphaId)}`),
  createAlphaBench: (body: AlphaBenchRequest) =>
    request<{ status: string; job_id: string }>("/alpha/bench", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  alphaBenchStreamUrl: (jobId: string) =>
    withAuthQuery(`${BASE}/alpha/bench/${encodeURIComponent(jobId)}/stream`),
  createAlphaCompare: (body: AlphaCompareRequest) =>
    request<{ status: string; job_id: string }>("/alpha/compare", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  alphaCompareStreamUrl: (jobId: string) =>
    withAuthQuery(`${BASE}/alpha/compare/${encodeURIComponent(jobId)}/stream`),

  // Connector runtime channel — privileged surface actions (NOT agent tools).
  // commit is the ONLY action that writes a mandate; halt trips the kill switch.
  commitMandate: (body: CommitMandateRequest) =>
    request<CommitMandateResponse>("/mandate/commit", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  haltLive: (session_id?: string, broker?: string, reason?: string) =>
    request<HaltLiveResponse>("/live/halt", {
      method: "POST",
      body: JSON.stringify({ session_id, broker, reason }),
    }),
  resumeLive: (session_id?: string, broker?: string, reason?: string) =>
    request<HaltLiveResponse>("/live/resume", {
      method: "POST",
      body: JSON.stringify({ session_id, broker, reason }),
    }),
  // Read the persistent runtime status across all authorized brokers (SPEC §7.5).
  // Polled by the RunnerStatus panel; a plain authenticated GET, never a chat message.
  getLiveStatus: () => request<LiveStatus>("/live/status"),
  authorizeLive: (broker: string) =>
    request<LiveAuthorizeResponse>("/live/authorize", {
      method: "POST",
      body: JSON.stringify({ broker }),
    }),
  // Start/stop the persistent runner (SPEC §7.5). Privileged surface actions, not agent tools.
  startLiveRunner: (broker: string) =>
    request<LiveRunnerResponse>("/live/runner/start", {
      method: "POST",
      body: JSON.stringify({ broker }),
    }),
  stopLiveRunner: (broker: string) =>
    request<LiveRunnerResponse>("/live/runner/stop", {
      method: "POST",
      body: JSON.stringify({ broker }),
    }),

  // 行情看板 — major index quotes (A-share + US)
  getMarketIndices: () => request<MarketIndex[]>("/market-indices"),

  // 自选股持久化
  getWatchlistCodes: (market: WatchlistMarket) =>
    request<{ market: string; codes: string[] }>(`/watchlist/codes?market=${market}`),
  setWatchlistCodes: (market: WatchlistMarket, codes: string[]) =>
    request<{ market: string; codes: string[] }>(`/watchlist/codes?market=${market}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codes }),
    }),
  addWatchlistCode: (market: WatchlistMarket, code: string) =>
    request<{ market: string; codes: string[] }>(
      `/watchlist/codes/add?market=${market}&code=${encodeURIComponent(code)}`,
      { method: "POST" },
    ),
  removeWatchlistCode: (market: WatchlistMarket, code: string) =>
    request<{ market: string; codes: string[] }>(
      `/watchlist/codes/remove?market=${market}&code=${encodeURIComponent(code)}`,
      { method: "DELETE" },
    ),

  // 自选股行情
  getWatchlistQuote: (codes: string[], market: WatchlistMarket) =>
    request<WatchlistQuote[]>(`/watchlist/quote?codes=${encodeURIComponent(codes.join(","))}&market=${market}`),

  // 自选股历史走势
  getWatchlistHistory: (code: string, period: string, market?: WatchlistMarket) =>
    request<WatchlistHistoryResponse>(
      `/watchlist/history?code=${encodeURIComponent(code)}&period=${encodeURIComponent(period)}` +
        (market ? `&market=${market}` : "")
    ),

  // 自选股估值走势（市盈率/市净率/总市值）
  getWatchlistValuation: (code: string, market: WatchlistMarket, metric: ValuationMetric, period: ValuationPeriod) =>
    request<ValuationResponse>(
      `/watchlist/valuation?code=${encodeURIComponent(code)}&market=${market}&metric=${metric}&period=${period}`
    ),

  getStockCapital: (code: string) =>
    request<StockCapitalResponse>(`/stock/${encodeURIComponent(code)}/capital`),

  getStockEvents: (code: string) =>
    request<StockEventsResponse>(`/stock/${encodeURIComponent(code)}/events`),

  // 自选股机会中心
  getOpportunities: (filters: OpportunityFilters = {}) => {
    const q = new URLSearchParams();
    if (filters.market && filters.market !== "all") q.set("market", filters.market);
    if (filters.signal && filters.signal !== "all") q.set("signal", filters.signal);
    if (filters.level && filters.level !== "all") q.set("level", filters.level);
    const query = q.toString();
    return request<OpportunityList>(`/opportunities${query ? `?${query}` : ""}`);
  },
  getOpportunityDetail: (market: "hk" | "us", code: string, snapshotDate?: string) =>
    request<OpportunityDetail>(
      `/opportunities/${market}/${encodeURIComponent(code)}` +
        (snapshotDate ? `?date=${encodeURIComponent(snapshotDate)}` : "")
    ),
  getOpportunityHistory: (market: "hk" | "us", code: string, limit = 30) =>
    request<OpportunityHistoryPoint[]>(
      `/opportunities/${market}/${encodeURIComponent(code)}/history?limit=${limit}`
    ),
  refreshOpportunities: (markets: Array<"hk" | "us">, force = false) =>
    request<OpportunityRefreshJob>("/opportunities/refresh", {
      method: "POST",
      body: JSON.stringify({ markets, force }),
    }),
  getOpportunityRefreshJob: (jobId: string) =>
    request<OpportunityRefreshJob>(`/opportunities/refresh/${encodeURIComponent(jobId)}`),
  getOpportunityCalibration: (scope: "top3" | "all" = "top3") =>
    request<OpportunityCalibrationSummary>(`/opportunities/calibration?scope=${scope}`),

  startHistoricalEventRun: (market: "cn" | "hk" | "us", code: string, companyName: string, period: HistoricalEventPeriod, force = false) =>
    request<HistoricalEventRun>("/historical-events/runs", {
      method: "POST",
      body: JSON.stringify({ market, code, company_name: companyName, period, force }),
    }),
  getHistoricalEventRun: (runId: string) =>
    request<HistoricalEventRun>(`/historical-events/runs/${encodeURIComponent(runId)}`),
  getHistoricalEvents: (market: "cn" | "hk" | "us", code: string, period: HistoricalEventPeriod) =>
    request<HistoricalEvent[]>(`/historical-events/${market}/${encodeURIComponent(code)}?period=${period}`),

  getAnalyticsTrends: (metric: string, days: AnalyticsDays = 30) =>
    request<AnalyticsTrendResponse>(`/api/analytics/trends?metric=${encodeURIComponent(metric)}&days=${days}`),
  getAnalyticsUsage: (days: AnalyticsDays = 30) =>
    request<AnalyticsUsageResponse>(`/api/analytics/usage?days=${days}`),
  getAnalyticsSystemHealth: (days: AnalyticsDays = 30) =>
    request<AnalyticsSystemHealthResponse>(`/api/analytics/system-health?days=${days}`),
  getAnalyticsResearchQuality: (params: AnalyticsResearchQualityParams) => {
    const query = new URLSearchParams({ days: String(params.days), subject: params.subject });
    if (params.market) query.set("market", params.market);
    if (params.horizon) query.set("horizon", params.horizon);
    if (params.regime) query.set("regime", params.regime);
    return request<AnalyticsResearchQualityResponse>(`/api/analytics/research-quality?${query}`);
  },
  getAnalyticsDevelopment: (days: AnalyticsDays = 30, release?: string, windowDays: 7 | 30 = 7) => {
    const query = new URLSearchParams({ days: String(days), window_days: String(windowDays) });
    if (release) query.set("release", release);
    return request<AnalyticsDevelopmentResponse>(`/api/analytics/development?${query}`);
  },
  getEdgeScorecard: (days: AnalyticsDays = 90, costBps = 15) =>
    request<EdgeScorecardResponse>(`/api/analytics/edge-scorecard?days=${days}&cost_bps=${costBps}`),

};

export type AnalyticsDays = 7 | 30 | 90;
export type AnalyticsFreshness = "fresh" | "stale" | "no_data";

export interface AnalyticsSourceState {
  source: string;
  status: "available" | "partial" | "no_data" | "source_unavailable" | "error";
  last_attempted_at: string;
  last_success_at: string | null;
  data_through: string | null;
  records_scanned: number;
  events_written: number;
  coverage_days: number;
  reason: string | null;
}

export interface AnalyticsCoverage {
  window_days: number;
  covered_days: number;
  coverage_rate: number;
  sources: AnalyticsSourceState[];
}

export interface AnalyticsMetricPoint {
  bucket: string;
  granularity?: "hour" | "day" | "release";
  domain?: "usage" | "system" | "data" | "research" | "development" | "health";
  metric: string;
  dimensions: Record<string, string>;
  value: number | null;
  numerator?: number | null;
  denominator?: number | null;
  sample_count: number;
  interval_low?: number | null;
  interval_high?: number | null;
  calculation_version?: string;
}

export interface AnalyticsFunnelStep {
  step: string;
  numerator: number;
  denominator: number;
  rate: number | null;
}

export interface AnalyticsTrendResponse {
  data_through: string | null;
  generated_at: string;
  sample_count: number;
  calculation_version: string;
  warnings: string[];
  days: AnalyticsDays;
  points: AnalyticsMetricPoint[];
  freshness: AnalyticsFreshness;
  coverage: AnalyticsCoverage;
}

export interface AnalyticsUsageResponse extends AnalyticsTrendResponse {
  funnel: AnalyticsFunnelStep[];
}

export type AnalyticsSystemHealthResponse = AnalyticsTrendResponse;

export interface AnalyticsResearchQualityParams {
  days: AnalyticsDays;
  subject: "scanner" | "forecast" | "backtest" | "paper_trading";
  market?: string;
  horizon?: string;
  regime?: string;
}

export interface AnalyticsResearchSeriesPoint {
  bucket: string;
  subject: string;
  subject_id: string;
  market: string;
  horizon: string;
  regime: string;
  metric: string;
  value: number | null;
  sample_count: number;
  interval_low: number | null;
  interval_high: number | null;
  formula_version: string;
  reason: string | null;
}

export interface AnalyticsResearchQualityResponse {
  data_through: string | null;
  generated_at: string;
  sample_count: number;
  calculation_version: string;
  warnings: string[];
  days: AnalyticsDays;
  status: "available" | "insufficient_sample" | "no_data";
  value: number | null;
  series: AnalyticsResearchSeriesPoint[];
  freshness: AnalyticsFreshness;
  coverage: AnalyticsCoverage;
}

export type EdgeVerdict = "edge" | "no_edge" | "insufficient";
export type EdgeConfidence = "significant" | "point_estimate" | "insufficient";

export interface EdgeScorecardRow {
  id: string;
  source: "scanner" | "forecast" | "paper_trading";
  market: string;
  horizon: string;
  subject_id: string;
  metric: string;
  metric_label: string;
  unit: "pct" | "accuracy" | "sharpe";
  baseline: number;
  gross_value: number | null;
  value: number | null;
  cost_applied: number;
  interval_low: number | null;
  interval_high: number | null;
  sample_count: number;
  verdict: EdgeVerdict;
  confidence: EdgeConfidence;
  data_through: string | null;
  freshness: AnalyticsFreshness;
}

export interface EdgeScorecardResponse {
  generated_at: string;
  calculation_version: string;
  days: AnalyticsDays;
  cost_bps: number;
  summary: { edge: number; no_edge: number; insufficient: number };
  rows: EdgeScorecardRow[];
}

export interface AnalyticsCommit {
  sha: string; authored_at: string; author: string; subject: string;
  files_changed: number; insertions: number; deletions: number;
  modules: string[]; test_files_changed: number;
}
export interface AnalyticsFeatureGroup {
  label: string; commit_shas: string[]; subjects: string[]; modules: string[];
  started_at: string; ended_at: string; files_changed: number; insertions: number; deletions: number;
}
export interface AnalyticsRelease { tag: string; sha: string; created_at: string; }
export interface ReleaseMetricComparison {
  metric: string; before_value: number | null; after_value: number | null;
  before_sample_count: number; after_sample_count: number;
}
export interface AnalyticsReleaseComparison {
  status: string; tag: string; window_days?: number; metrics: ReleaseMetricComparison[];
  causal: false; disclaimer: string;
}
export interface AnalyticsDevelopmentResponse {
  data_through: string | null; generated_at: string; sample_count: number;
  calculation_version: string; warnings: string[]; days: AnalyticsDays;
  commits: AnalyticsCommit[]; feature_groups: AnalyticsFeatureGroup[];
  module_churn: Array<{ module: string; files_changed: number; insertions: number; deletions: number; changed_lines: number }>;
  releases: AnalyticsRelease[]; release_comparison: AnalyticsReleaseComparison | null;
}

// --- 行情看板 types ---

export type WatchlistMarket = "cn" | "hk" | "us";
export type HistoricalEventPeriod = "1Y" | "3Y" | "5Y" | "ALL";

export interface HistoricalEventEvidence {
  title: string;
  url: string;
  snippet: string;
  source: string;
  published_at: string | null;
  evidence_type: string;
}

export interface HistoricalEvent {
  event_id: string;
  market: "cn" | "hk" | "us";
  symbol: string;
  company_name: string;
  start_date: string;
  end_date: string;
  direction: "up" | "down";
  return_pct: number;
  trigger_windows: number[];
  volatility_filter_available: boolean;
  benchmark_symbol: string;
  benchmark_return_pct: number | null;
  relative_return_pct: number | null;
  market_context: string;
  driver_type: string;
  primary_driver: string;
  narrative: string;
  confidence: "高" | "中" | "低";
  evidence: HistoricalEventEvidence[];
  alternative_factors: string[];
  causality_note: string;
  detector_version: string;
  analysis_version: string;
  analyzed_at: string;
}

export interface HistoricalEventRun {
  run_id: string;
  market: "cn" | "hk" | "us";
  symbol: string;
  company_name: string;
  period: HistoricalEventPeriod;
  status: "pending" | "running" | "completed" | "failed";
  progress: number;
  stage: string;
  cached: boolean;
  event_count: number;
  error: string | null;
}

export interface NewsCenterMatch {
  market: string; code: string; match_level: string; confidence: number;
  direction?: "positive" | "neutral" | "negative" | null; strength?: number | null;
}
export interface NewsCenterArticle {
  article_id: string; source: string; title: string; url: string; published_at: string;
  summary: string; sector: string; matches: NewsCenterMatch[]; importance: number; major: boolean;
  language?: "zh" | "en";
}
export interface NewsCenterList { items: NewsCenterArticle[]; total: number; sectors: string[]; }
export interface NewsAiMajorItem { title: string; summary: string; impact: "positive" | "negative" | "neutral"; }
export interface NewsCenterDigest {
  date: string; article_count: number; watchlist_count: number; positive_count: number;
  negative_count: number; summary: string; major_items: NewsCenterArticle[];
  ai_summary?: string | null; ai_major?: NewsAiMajorItem[];
  ai_generated_at?: string | null; ai_model?: string | null;
  ai_source?: "local" | "web" | "fallback" | null; ai_enriching?: boolean;
}
export interface NewsCenterRefreshResult { fetched: number; total: number; latest_date?: string | null; }
export interface NewsCenterFilters {
  date?: string; sector?: string; direction?: string; query?: string;
  symbol?: string; watchlistOnly?: boolean;
  language?: "zh" | "en";
}

export type PriceHistoryPeriod = "1D" | "1M" | "3M" | "6M" | "YTD" | "1Y" | "2Y" | "3Y" | "4Y" | "5Y" | "ALL";

export interface PriceHistoryBar {
  date: string;
  close: number;
  volume: number;
  /** Present for daily bars whose source carries them; needed for ATR. */
  high?: number;
  low?: number;
}

export interface WatchlistHistoryResponse {
  code: string;
  name: string;
  period: PriceHistoryPeriod;
  bars: PriceHistoryBar[];
  metrics?: WatchlistHistoryMetrics;
}

export interface PriceHistoryMetricSummary {
  total_return: number;
  annual_return: number;
  max_drawdown: number;
  max_loss: number;
  sharpe: number;
  calmar: number;
  sortino: number;
  contributions?: number;
}

export interface WatchlistHistoryMetrics {
  buy_and_hold: PriceHistoryMetricSummary | null;
  daily_dca: PriceHistoryMetricSummary | null;
}

export type ValuationMetric = "pe" | "pb" | "mktcap";
export type ValuationPeriod = "1Y" | "3Y" | "5Y" | "10Y" | "ALL";

export interface ValuationPoint {
  date: string;
  value: number;
}

export interface ValuationResponse {
  code: string;
  market: WatchlistMarket;
  metric: ValuationMetric;
  period: ValuationPeriod;
  points: ValuationPoint[];
}

export interface StockCapitalResponse {
  code: string;
  error?: string;
  margin: { date: string; rzye: number; rzmre: number; rqye: number; rzrqye: number }[];
  holders: { date: string; holder_num: number; change_ratio: number; avg_shares: number }[];
  block_trades: { date: string; price: number; premium_pct: number; amount: number; buyer: string; seller: string }[];
  dividends: { date: string; bonus_rmb: number; transfer_ratio: number; bonus_ratio: number }[];
  fund_flow: { date: string; main_net: number; super_net: number }[];
  fund_flow_20d_main_net: number;
}

export interface LockupRow { date: string; type: string; shares: number; ratio: number }
export interface LhbRecord { date: string; reason: string; net_buy_wan: number; turnover: number }
export interface LhbSeat { name: string; buy_wan: number; sell_wan: number; net_wan: number }

export interface StockEventsResponse {
  code: string;
  error?: string;
  asof: string;
  lockup: { history: LockupRow[]; upcoming: LockupRow[] };
  dragon_tiger: { records: LhbRecord[]; seats: { buy: LhbSeat[]; sell: LhbSeat[] } };
}

export interface WatchlistQuote {
  code: string;
  name: string;
  price: number;
  change_pct: number;
  prev_close: number;
  error?: string;
}

export type OpportunityLevel = "优先关注" | "值得观察" | "暂不参与" | "数据不足";
export type OpportunityAction = "entry" | "add" | "hold" | "exit" | "risk_exit" | "wait" | "none";
export type OpportunityDimension = "strategy" | "trend" | "risk" | "news" | "valuation";
export type OpportunityDriver = "strategy" | "news" | "mixed";

export interface OpportunityItem {
  market: "hk" | "us";
  code: string;
  company_name: string;
  snapshot_date: string;
  score: number | null;
  score_change: number | null;
  level: OpportunityLevel;
  latest_action: OpportunityAction;
  signal_date: string | null;
  strategy_name: string | null;
  strategy_label: string | null;
  primary_reason: string;
  risk_reasons: string[];
  dimensions: Record<OpportunityDimension, number | null>;
  data_as_of: string;
  stale: boolean;
  degraded: boolean;
  missing_dimensions: string[];
  score_version: string;
  strategy_version: string;
  driver_type?: OpportunityDriver;
  driver_summary?: string;
  strategy_contribution?: number | null;
  news_contribution?: number | null;
}

export interface OpportunityNewsImpact {
  article_id: string;
  market: "hk" | "us";
  code: string;
  direction: "positive" | "neutral" | "negative";
  strength: number | null;
  confidence: number | null;
  horizon: string;
  summary: string;
  rationale: string;
  match_level: "direct" | "industry" | "macro";
  published_at: string | null;
  title: string;
  source: string;
  url: string;
}

export interface OpportunityDetail extends OpportunityItem {
  news: OpportunityNewsImpact[];
  explanations: string[];
  history_available: boolean;
}

export type OpportunityHistoryPoint = OpportunityItem;

export interface OpportunityRefreshJob {
  job_id: string;
  status: "queued" | "running" | "completed" | "failed";
  markets: Array<"hk" | "us">;
  trigger: string;
  completed: number;
  total: number;
  created_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  updated_at: string | null;
  error: string | null;
}

export interface OpportunityList {
  items: OpportunityItem[];
  latest_success_at: string | null;
  active_job: OpportunityRefreshJob | null;
  last_refresh_error: string | null;
}

export interface OpportunityCalibrationPeriod {
  horizon_days: 5 | 20 | 60;
  completed_samples: number;
  pending_samples: number;
  missing_samples: number;
  win_rate: number | null;
  outperformance_rate: number | null;
  average_return: number | null;
  average_excess_return: number | null;
  max_loss: number | null;
}

export interface OpportunityCalibrationSummary {
  scope: "top3" | "all";
  periods: OpportunityCalibrationPeriod[];
  calculated_at: string | null;
  contains_fixed_universe_backfill: boolean;
  methodology_note: string;
}

export interface OpportunityFilters {
  market?: "all" | "hk" | "us";
  signal?: "all" | OpportunityAction;
  level?: "all" | OpportunityLevel;
}

export interface FactorScreening {
  id: string;
  zoo: string;
  ir: number;
  mono: number;
  q_means: number[];
  kept: boolean;
}

export interface ScanAccuracyHorizon {
  n: number;
  mean?: number;
  hit_rate?: number;
  top_q_mean?: number;
  bottom_q_mean?: number;
  spread?: number;
  ic?: number;
}
export interface ScanAccuracy {
  universe: string;
  provider?: string | null;
  total_tracked: number;
  horizons: { fwd_1d: ScanAccuracyHorizon; fwd_5d: ScanAccuracyHorizon; fwd_10d: ScanAccuracyHorizon; fwd_20d: ScanAccuracyHorizon };
  timeseries: { date: string; n: number; mean_1d: number }[];
}

export interface QuintileResponse {
  rebal_days: number;
  cost_bps: number;
  n_periods: number;
  quintile_returns: Record<string, number[]>;
  long_short: number[];
  dates: string[];
  summary: Record<string, { total_return: number; annual_return: number; annual_vol: number; sharpe: number; max_drawdown: number }>;
  spread_summary: { total_return: number; annual_return: number; annual_vol: number; sharpe: number; max_drawdown: number };
  long_q?: string;
  short_q?: string;
  screening?: FactorScreening[];
}

export interface WalkForwardFold {
  fold: number;
  is_start: string;
  is_end: string;
  oos_start: string;
  oos_end: string;
  n_factors_kept: number;
  factors_kept: string[];
  oos_ls_return: number;
  oos_periods?: number;
}

export interface WalkForwardResponse {
  rebal_days: number;
  cost_bps: number;
  is_days: number;
  oos_days: number;
  n_folds: number;
  folds: WalkForwardFold[];
  quintile_returns: Record<string, number[]>;
  long_short: number[];
  dates: string[];
  n_periods: number;
  summary: Record<string, { total_return: number; annual_return: number; annual_vol: number; sharpe: number; max_drawdown: number }>;
  spread_summary: { total_return: number; annual_return: number; annual_vol: number; sharpe: number; max_drawdown: number };
  long_q?: string;
  short_q?: string;
}

export interface ScanPortfolioResponse {
  universe: string;
  as_of: string;
  n_stocks: number;
  n_factors_used: number;
  factors_used: string[];
  portfolio: Record<string, string[]>;
  q1_count: number;
  q1_details?: { symbol: string; score: number }[];
  cached?: boolean;
}

export interface MarketIndex {
  code: string;
  name: string;
  market: string;
  price: number;
  change_pct: number;
  prev_close: number;
}

export interface NewsItem {
  title: string;
  summary: string;
  time: string;
  source: string;
  url: string;
}

export interface IndustryReport {
  date: string;
  org: string;
  title: string;
  segment: string;
  url: string;
  source?: string;
}

export interface IndustryReportsResponse {
  reports: IndustryReport[];
  cached: boolean;
  stale?: boolean;
  error?: string;
  begin: string;
  end: string;
}

export type ResearchAnalysisRating = "buy" | "hold" | "sell";
export type ResearchAnalysisStatus = "queued" | "running" | "completed" | "failed";
export type ResearchAnalysisMarket = "auto" | "us" | "hk";
export type ResearchAnalysisMode = "fast" | "full";

export interface ResearchAnalysisCreate {
  symbol: string;
  market?: ResearchAnalysisMarket;
  analysis_date?: string | null;
  mode?: ResearchAnalysisMode;
}

export interface ResearchAnalysisReport {
  rating: ResearchAnalysisRating;
  confidence: number;
  horizon: string;
  summary: string;
  bull_case: string;
  bear_case: string;
  technical_view: string;
  fundamental_view: string;
  sentiment_news_view: string;
  risk_factors: string[];
  suggested_action: string;
  disclaimer: string;
  structured: boolean;
}

export interface ResearchAnalysisRun {
  run_id: string;
  symbol: string;
  market: string;
  company_name?: string | null;
  analysis_date: string;
  mode: ResearchAnalysisMode;
  created_at: string;
  updated_at: string;
  status: ResearchAnalysisStatus;
  rating?: ResearchAnalysisRating | null;
  confidence?: number | null;
  summary: string;
  report?: ResearchAnalysisReport | null;
  report_markdown: string;
  raw_decision?: unknown;
  error?: string | null;
  analysis_config: Record<string, unknown>;
}

export interface ResearchAnalysisList {
  items: ResearchAnalysisRun[];
}

export interface ResearchAnalysisListParams {
  symbol?: string;
  market?: "all" | "us" | "hk";
  rating?: "all" | ResearchAnalysisRating;
  query?: string;
  date?: string;
  limit?: number;
}

// ── Paper Trading types ──────────────────────────────────────────────────────

export interface PaperHolding {
  symbol: string;
  market: "us" | "hk" | "cn";
  allocation_pct: number;
}

export type ManagedAssetType = "stock" | "fund" | "bond";

export interface AssetManagementCandidate {
  symbol: string;
  market: "us" | "hk" | "cn";
  name: string;
  asset_type: ManagedAssetType;
}

export interface ManualAllocation {
  symbol: string;
  market: "us" | "hk" | "cn" | "cash";
  name: string;
  asset_type: ManagedAssetType | "cash";
  weight: number;
}

export interface PortfolioDefinition {
  allocations: ManualAllocation[];
  initial_capital?: number;
  installments?: number;
  interval_days?: number;
}

export interface PortfolioBacktestRequest extends PortfolioDefinition { years?: number; rebalance_months?: number }
export interface AssetEquityPoint { date: string; value: number; cumulative_return: number }
export interface PortfolioBacktestResult {
  start_date: string; end_date: string; initial_capital: number; final_value: number;
  total_profit: number; total_return: number; cagr: number; annual_average_return: number; max_drawdown: number;
  annual_volatility: number; installments: number; investment_completed_date: string;
  rebalances: number; rebalance_dates: string[];
  annual_returns: Array<{ year: number; return_rate: number }>;
  curve: AssetEquityPoint[]; warnings: string[];
}
export interface TrackerPosition {
  symbol: string; market: string; name: string; target_weight: number; quantity: number;
  price_native: number; currency: string; fx_to_usd: number; value_usd: number;
  actual_weight: number; price_date: string;
}
export interface TrackingPortfolio {
  tracker_id: string; status: "building" | "active" | "stopped"; created_at: string;
  initial_capital: number; current_value: number; cumulative_return: number; today_return: number;
  completed_installments: number; total_installments: number; next_installment_date: string | null;
  investment_completed_date: string | null; completed_rebalances: number;
  last_rebalance_date: string | null; next_rebalance_date: string | null;
  strategic_cash: number; deployment_cash: number; positions: TrackerPosition[];
  curve: AssetEquityPoint[]; last_updated: string; warnings: string[];
}

export interface PaperStrategyConfig {
  name:
    | "buy_and_hold"
    | "dca"
    | "grid"
    | "momentum_breakout"
    | "moving_average_cross"
    | "rsi_reversion"
    | "volatility_target"
    | "drawdown_rebalance"
    | "smart_dca"
    | "dca_then_hold"
    | "dca_two_year_then_hold"
    | "trend_volatility_filter"
    | "donchian_breakout"
    | "bollinger_reversion"
    | "trailing_stop"
    | "monthly_rebalance"
    | "macd_divergence"
    | "dual_momentum"
    | "atr_trend_stop"
    | "mean_reversion_scaleout"
    | "enhanced_dca_trend"
    | "breakout_pullback"
    | "quality_momentum"
    | "low_volatility_rotation"
    | "volatility_squeeze_breakout"
    | "risk_parity"
    | "price_volume_efficiency"
    | "accelerated_dca_entry"
    | "deep_drawdown_recovery"
    | "ma200_timing"
    | "value_averaging"
    | "atr_risk_budget";
  params: Record<string, unknown>;
}

export interface PaperTradingCreate {
  title?: string;
  holdings: PaperHolding[];
  strategy: PaperStrategyConfig;
  start_date: string;
  end_date: string;
  initial_usd?: number;
  initial_hkd?: number;
}

export interface RobustOptimizeRequest {
  holdings: PaperHolding[];
  strategies: { name: string; params: Record<string, unknown> }[];
  start_date?: string;
  end_date: string;
  initial_usd?: number;
  initial_hkd?: number;
  window_years?: number;
  step_years?: number;
}

export interface RobustWindow {
  label: string;
  start: string;
  end: string;
  is_full: boolean;
}

export interface RobustCell {
  status: "ok" | "failed";
  rank?: number;
  score?: number;
  total_return?: number;
  max_loss?: number;
  annual_return?: number;
  max_drawdown?: number;
  annual_excess_vs_hold?: number | null;
  composite_score?: number;
}

export interface RobustBeatCount {
  beating: number;
  total: number;
}

export interface RobustStrategyRow {
  name: string;
  cells: RobustCell[];
  mean_rank: number;
  worst_rank: number;
  rank_std: number;
  ok_count: number;
  mean_score: number | null;
  mean_return: number;
  mean_max_loss: number;
  mean_composite_score?: number | null;
  mean_annual_return?: number;
  mean_max_drawdown?: number;
  mean_annual_excess_vs_hold?: number | null;
  mean_excess_vs_hold?: number | null;
  windows_beating_hold?: RobustBeatCount | null;
}

export interface RobustBaseline {
  name: string;
  mean_rank: number;
  mean_return: number;
  mean_max_loss: number;
  mean_score: number | null;
}

export interface RobustEnsemble {
  members: string[];
  cells: RobustCell[];
  ok_count: number;
  mean_score: number;
  mean_return: number;
  mean_max_loss: number;
  beats_winner: boolean;
  mean_excess_vs_hold: number | null;
  windows_beating_hold: RobustBeatCount | null;
}

export interface RobustParamVariant {
  param: string;
  value: number;
  mean_score: number | null;
  beats_hold: boolean | null;
}

export interface RobustParamSensitivity {
  name: string;
  verdict: "robust" | "sensitive" | "no_params";
  base_score: number | null;
  variants: RobustParamVariant[];
  worst_score: number | null;
}

export interface RobustOptimizeResult {
  windows: RobustWindow[];
  strategies: RobustStrategyRow[];
  best_strategy: string | null;
  baseline?: RobustBaseline | null;
  ensemble?: RobustEnsemble | null;
  param_sensitivity?: RobustParamSensitivity[];
  window_years: number;
  step_years: number;
  data_start: string;
  data_end: string;
  limiting_symbols: string[];
  history_cap_years: number;
}

export interface PaperTradingRun {
  run_id: string;
  title: string;
  holdings: PaperHolding[];
  strategy: PaperStrategyConfig;
  start_date: string;
  end_date: string;
  initial_usd: number;
  initial_hkd: number;
  initial_total_usd: number;
  status: "queued" | "running" | "completed" | "failed";
  created_at: string;
  updated_at: string;
  experiment?: ExperimentMetadata | null;
  metrics: Record<string, unknown> | null;
  equity_curve: EquityPoint[] | null;
  trades: PaperTrade[] | null;
  error: string | null;
}

export interface ExperimentMetadata {
  schema_version: string;
  code_version: string;
  metric_version: string;
  data_sources: string[];
  data_start: string;
  data_end: string;
  benchmark: string;
  cost_model: Record<string, Record<string, number>>;
  reproducibility_key: string;
}

export interface PaperTrade {
  symbol: string;
  direction: number;
  entry_price: number;
  exit_price: number;
  entry_time: string;
  exit_time: string;
  size: number;
  pnl: number;
  pnl_pct: number;
  exit_reason: string;
  holding_bars: number;
  commission: number;
}

export interface PaperTradingList {
  items: PaperTradingRun[];
}

export interface PaperTradingExperimentComparison {
  items: Array<Pick<PaperTradingRun, "run_id" | "title" | "status" | "strategy" | "start_date" | "end_date" | "experiment" | "metrics">>;
  missing_run_ids: string[];
}

export interface HSTechBestStrategyCandidate {
  strategy: { name: string; label?: string; params?: Record<string, unknown> };
  status: "completed" | "failed";
  metrics: {
    total_return?: number | null;
    annual_return?: number | null;
    annual_vol?: number | null;
    sharpe?: number | null;
    max_loss?: number | null;
    max_drawdown?: number | null;
    trade_count?: number | null;
  } | null;
  error?: string | null;
}

export interface StrategyBacktestMetrics extends Record<string, unknown> {
  total_return?: number | null;
  annual_return?: number | null;
  annual_vol?: number | null;
  sharpe?: number | null;
  max_loss?: number | null;
  max_drawdown?: number | null;
  trade_count?: number | null;
}

export interface HSTechBestStrategyRun {
  run_id: string;
  title: string;
  status: "completed" | "failed";
  strategy: { name: string; label?: string; params?: Record<string, unknown> };
  start_date: string;
  end_date: string;
  metrics: StrategyBacktestMetrics | null;
  equity_curve: EquityPoint[];
  trades: TradeSignal[];
  paper_trades?: PaperTrade[];
  error: string | null;
}

export interface HSTechBestStrategyResponse {
  code: string;
  name: string;
  market: string;
  start_date: string;
  end_date: string;
  initial_total_usd: number;
  best: HSTechBestStrategyRun;
  candidates: HSTechBestStrategyCandidate[];
  summary: string;
  cached?: boolean;
  reliable?: boolean;
  signal_as_of?: string;
  selection_cached?: boolean;
  signal_cached?: boolean;
  robust_recommended?: string;  // the validated pick, even when overridden
  user_selected?: boolean;       // true when a manual strategy override is active
  selection?: {
    selected_strategy: string;
    selected_at?: string;
    valid_until?: string;
    reliable: boolean;
    training_end?: string;
    confidence_level?: "standard" | "low";
    history_note?: string;
    history_bars?: number;
  };
  oos_validation?: {
    start_date: string;
    end_date: string;
    passed: boolean;
    metrics?: {
      total_return?: number | null;
      sharpe?: number | null;
      max_loss?: number | null;
      max_drawdown?: number | null;
      trade_count?: number | null;
    };
  };
}

export interface ForecastResponse {
  code: string;
  name: string;
  market: string;
  horizon: number;
  history: PriceHistoryBar[];
  future_dates: string[];
  model: { point: number[]; p10: number[]; p50: number[]; p90: number[] } | null;
  model_available: boolean;
  model_error?: string | null;
  conformal_q?: number | null;
  context_used?: number | null;
  context_available?: number | null;
  baselines: { random_walk: number[]; drift: number[] };
  cached?: boolean;
}

export interface VolatilityForecast {
  point: number[];
  p10: number[];
  p50: number[];
  p90: number[];
  context_used: number;
  vol_window: number;
  input_unit: string;
}

export interface VolatilityRegime {
  current_vol: number;
  median_vol: number;
  percentile: number;
  regime: "low" | "normal" | "high";
  history_size: number;
}

export interface VolatilityRiskOverlay {
  multiplier: number;
  forecast_vol_peak: number;
  current_vol: number;
  median_vol: number;
  ratio: number;
  justification: string;
}

export interface VolatilityResponse {
  code: string;
  name: string;
  market: string;
  horizon: number;
  model_available: boolean;
  model_error?: string;
  forecast?: VolatilityForecast;
  regime?: VolatilityRegime;
  risk_overlay?: VolatilityRiskOverlay;
  history_vol?: number[];
  cached?: boolean;
}

export interface CalibrationResponse {
  code: string;
  name: string;
  market: string;
  model_available: boolean;
  n_folds: number;
  bt_horizon: number;
  context_used?: number | null;
  directional_accuracy?: { model: number | null; drift: number; n: number };
  mae?: { model: number | null; random_walk: number | null; drift: number | null };
  skill_vs_random_walk?: number | null;
  interval_coverage_80?: number | null;
  interval_score?: { model: number | null; random_walk: number | null };
  interval_score_skill?: number | null;
  mean_interval_width_pct?: number | null;
  conformal?: {
    target: number;
    coverage_raw: number;
    coverage_conformal: number;
    width_ratio: number | null;
  } | null;
  overlay?: {
    context_dates: string[];
    context: number[];
    future_dates: string[];
    p10: number[];
    p50: number[];
    p90: number[];
    realized: number[];
    q?: number | null;
  } | null;
}

export interface StrategyLikeMetrics {
  total_return: number;
  annual_return: number;
  annual_vol: number;
  sharpe: number;
  max_drawdown: number;
  max_loss?: number;
  calmar: number;
}

export interface StrategyMetrics {
  total_return: number;
  annual_return: number;
  annual_vol: number;
  max_drawdown: number;
  sharpe: number;
  win_rate: number;
  trade_count: number;
  excess_return: number;
  information_ratio: number;
  [k: string]: number;
}

export interface TradeSignal {
  entry_date: string;
  exit_date: string;
  entry_price: number;
  exit_price: number;
  pnl_pct: number;
  holding_bars: number;
  exit_reason: string;
}

export interface StrategyLeg {
  label?: string;
  metrics: StrategyMetrics;
  equity: [string, number][];
  trades?: TradeSignal[];
}

export interface StrategyResponse {
  code: string;
  name: string;
  market: string;
  model_available: boolean;
  params?: { rebalance: number; cost_bps: number; lead: number; eval_days: number; n_days: number };
  strategies?: { band_reversion: StrategyLeg; median_trend: StrategyLeg; vol_target: StrategyLeg };
  buy_and_hold?: StrategyLeg;
  dca?: StrategyLeg | null;
  beats_buy_and_hold?: boolean;
  best_excess_return?: number;
  vol_target_calmar_better?: boolean;
  cached?: boolean;
  error?: string;
}

export interface RobustnessAgg {
  median: number | null;
  mean: number | null;
  pct_positive: number | null;
}

export interface RobustnessRow {
  code: string;
  market: string;
  bh_return: number;
  band_reversion_excess: number;
  median_trend_excess: number;
  vol_target_excess: number;
  band_reversion_max_dd: number;
  vol_target_max_dd: number;
  [k: string]: number | string;
}

export interface RobustnessResponse {
  summary: {
    n: number;
    per_name: RobustnessRow[];
    excess: { band_reversion: RobustnessAgg; median_trend: RobustnessAgg; vol_target: RobustnessAgg };
    vol_target_dd_better_pct: number | null;
  };
  errors: { code: string; market: string; error: string }[];
  params: { context: number; rebalance: number; cost_bps: number };
}

export interface SmartTEvent {
  date: string;
  action: string;
  price: number;
  cash: number;
  shares: number;
  pnl: number;
  effective_cost: number;
  position_ratio: number;
  reason: string;
}

export interface SmartTResponse {
  code: string;
  name: string;
  market: string;
  period: string;
  params: {
    initial_position: number;
    core_position: number;
    tranche: number;
    buy_gap: number;
    sell_rebound: number;
    cost_take_profit: number;
    max_trades_per_month: number;
  };
  current_signal: {
    action: string;
    reason: string;
    suggested_cash: number;
    price: number;
    effective_cost: number;
    trapped_gap: number;
    position_ratio: number;
    cash_ratio: number;
    rsi: number | null;
  };
  summary: {
    final_value: number;
    cash: number;
    shares: number;
    realized_profit: number;
    effective_cost: number;
    cost_reduction: number;
    trade_count: number;
    sell_count: number;
    win_rate: number;
  };
  metrics: {
    smart_t: StrategyLikeMetrics;
    buy_and_hold: StrategyLikeMetrics;
  };
  smart_t: { label: string; equity: [string, number][] };
  buy_and_hold: { label: string; equity: [string, number][] };
  events: SmartTEvent[];
  cached?: boolean;
}

// --- Swarm types ---

export interface SwarmPreset {
  name: string;
  title: string;
  description: string;
  agent_count: number;
  variables: { name: string; description: string; required: boolean }[];
}

export interface SwarmRunSummary {
  id: string;
  preset_name: string;
  status: string;
  created_at: string;
  task_count: number;
  completed_count: number;
}

export interface LLMProviderOption {
  name: string;
  label: string;
  api_key_env?: string | null;
  base_url_env: string;
  default_model: string;
  default_base_url: string;
  api_key_required: boolean;
  auth_type?: string;
  login_command?: string | null;
}

export interface LLMSettings {
  provider: string;
  model_name: string;
  base_url: string;
  api_key_env?: string | null;
  api_key_configured: boolean;
  api_key_hint?: string | null;
  api_key_required: boolean;
  temperature: number;
  timeout_seconds: number;
  max_retries: number;
  reasoning_effort: string;
  sse_timeout_seconds: number;
  env_path: string;
  providers: LLMProviderOption[];
}

export interface UpdateLLMSettingsRequest {
  provider: string;
  model_name: string;
  base_url: string;
  api_key?: string;
  clear_api_key?: boolean;
  temperature: number;
  timeout_seconds: number;
  max_retries: number;
  reasoning_effort?: string;
}

export interface DataSourceSettings {
  tushare_token_configured: boolean;
  tushare_token_hint?: string | null;
  baostock_supported: boolean;
  baostock_installed: boolean;
  baostock_message: string;
  env_path: string;
}

export interface UpdateDataSourceSettingsRequest {
  tushare_token?: string;
  clear_tushare_token?: boolean;
}

// --- Types matching backend API contracts ---

export interface RunListItem {
  run_id: string;
  status: string;
  created_at: string;
  prompt?: string;
  total_return?: number;
  sharpe?: number;
  codes?: string[];
  start_date?: string;
  end_date?: string;
}

export interface PriceBar {
  time: string;
  timestamp?: string;
  code?: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TradeMarker {
  time: string;
  timestamp?: string;
  code?: string;
  side: "BUY" | "SELL";
  price: number;
  qty?: number;
  reason?: string;
  text?: string;
}

export interface EquityPoint {
  time: string;
  equity: string | number;
  drawdown: string | number;
}

export interface ValidationData {
  monte_carlo?: {
    actual_sharpe: number;
    actual_max_dd: number;
    p_value_sharpe: number;
    p_value_max_dd: number;
    simulated_sharpe_mean: number;
    simulated_sharpe_std: number;
    simulated_sharpe_p5: number;
    simulated_sharpe_p95: number;
    n_simulations: number;
    n_trades: number;
    error?: string;
  };
  bootstrap?: {
    observed_sharpe: number;
    ci_lower: number;
    ci_upper: number;
    median_sharpe: number;
    prob_positive: number;
    confidence: number;
    n_bootstrap: number;
    error?: string;
  };
  walk_forward?: {
    n_windows: number;
    windows: Array<{
      window: number;
      start: string;
      end: string;
      return: number;
      sharpe: number;
      max_dd: number;
      trades: number;
      win_rate: number;
    }>;
    profitable_windows: number;
    consistency_rate: number;
    return_mean: number;
    return_std: number;
    sharpe_mean: number;
    sharpe_std: number;
    error?: string;
  };
}

export interface RunData {
  status: string;
  run_id: string;
  prompt?: string;
  elapsed_seconds?: number;
  run_directory?: string;
  run_stage?: string;
  run_context?: Record<string, unknown>;

  metrics?: BacktestMetrics;
  artifacts?: ArtifactInfo[];
  run_card?: RunCard;
  validation?: ValidationData;

  price_series?: Record<string, PriceBar[]>;
  indicator_series?: Record<string, Record<string, IndicatorPoint[]>>;
  trade_markers?: TradeMarker[];
  equity_curve?: EquityPoint[];
  trade_log?: Array<Record<string, string>>;
  run_logs?: Array<{ source?: string; line_number?: number; message?: string }>;
}

export interface RunCard {
  schema_version?: string;
  generated_at?: string;
  run_dir?: string;
  backtest?: Record<string, unknown>;
  reproducibility?: Record<string, unknown>;
  data_sources?: string[];
  metrics?: Record<string, unknown>;
  validation?: unknown;
  warnings?: string[];
  artifacts?: RunCardArtifact[];
  [key: string]: unknown;
}

export interface RunCardArtifact {
  path: string;
  size_bytes: number;
  sha256: string;
}

export interface BacktestMetrics {
  final_value: number;
  total_return: number;
  annual_return: number;
  annual_vol: number;
  max_drawdown: number;
  max_loss: number;
  sharpe: number;
  win_rate: number;
  trade_count: number;
  [key: string]: number;
}


export interface IndicatorPoint {
  time: string;
  value: number;
}

export interface ArtifactInfo {
  name: string;
  path: string;
  type: string;
  size: number;
  exists: boolean;
}

export interface PineScriptResult {
  exists: boolean;
  content: string | null;
}

export interface SessionItem {
  session_id: string;
  title?: string;
  status?: string;
  created_at?: string;
  updated_at?: string;
  last_attempt_id?: string;
}

// --- Goal types ---

export type GoalStatus =
  | "active"
  | "paused"
  | "waiting_user"
  | "needs_refresh"
  | "insufficient_evidence"
  | "compliance_blocked"
  | "blocked"
  | "budget_limited"
  | "usage_limited"
  | "complete"
  | "cancelled"
  | "superseded";

export type GoalRiskTier =
  | "research_general"
  | "market_specific_short_term"
  | "personalized_advice_or_position_sizing";

export interface GoalRecord {
  goal_id: string;
  session_id: string;
  status: GoalStatus;
  objective: string;
  ui_summary: string;
  source: string;
  protocol: string;
  risk_tier: GoalRiskTier;
  token_budget?: number | null;
  tokens_used: number;
  turn_budget?: number | null;
  turns_used: number;
  time_budget_seconds?: number | null;
  time_used_seconds: number;
  budget_wrapup_sent: boolean;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
  recap?: string | null;
}

export interface GoalClaim {
  claim_id: string;
  goal_id: string;
  session_id: string;
  claim_type: string;
  text: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface GoalCriterion {
  criterion_id: string;
  goal_id: string;
  session_id: string;
  text: string;
  required: boolean;
  status: string;
  freshness_requirement?: string | null;
  protocol_step?: string | null;
  created_at: string;
  updated_at: string;
}

export interface GoalEvidence {
  evidence_id: string;
  goal_id: string;
  session_id: string;
  text: string;
  criterion_id?: string | null;
  claim_id?: string | null;
  evidence_type: string;
  tool_call_id?: string | null;
  run_id?: string | null;
  source_provider?: string | null;
  source_type?: string | null;
  source_uri?: string | null;
  symbol_universe: string[];
  benchmark: string[];
  timeframe?: string | null;
  method?: string | null;
  assumptions: Record<string, unknown>;
  artifact_path?: string | null;
  artifact_hash?: string | null;
  retrieved_at: string;
  data_as_of?: string | null;
  freshness_status: string;
  verification_status: string;
  confidence?: string | null;
  caveat?: string | null;
  contradicts_claim_ids: string[];
  created_at: string;
}

export interface GoalSnapshot {
  goal: GoalRecord;
  claims: GoalClaim[];
  criteria: GoalCriterion[];
  evidence: GoalEvidence[];
  evidence_count: number;
}

export interface CreateGoalRequest {
  objective: string;
  criteria?: string[];
  ui_summary?: string;
  protocol?: string;
  risk_tier?: GoalRiskTier;
  token_budget?: number;
  turn_budget?: number;
  time_budget_seconds?: number;
}

export interface AddGoalEvidenceRequest {
  goal_id: string;
  expected_goal_id: string;
  text: string;
  criterion_id?: string | null;
  claim_id?: string | null;
  evidence_type?: string;
  tool_call_id?: string | null;
  run_id?: string | null;
  source_provider?: string | null;
  source_type?: string | null;
  source_uri?: string | null;
  symbol_universe?: string[];
  benchmark?: string[];
  timeframe?: string | null;
  method?: string | null;
  assumptions?: Record<string, unknown>;
  artifact_path?: string | null;
  artifact_hash?: string | null;
  data_as_of?: string | null;
  confidence?: string | null;
  caveat?: string | null;
  contradicts_claim_ids?: string[];
}

export interface UpdateGoalRequest {
  goal_id: string;
  expected_goal_id: string;
  objective?: string;
  ui_summary?: string;
}

export interface UpdateGoalResponse {
  goal: GoalRecord;
  snapshot: GoalSnapshot;
}

export interface AddGoalEvidenceResponse {
  evidence: GoalEvidence;
  snapshot: GoalSnapshot;
}

export interface GoalAuditRowRequest {
  criterion_id: string;
  result: string;
  evidence_ids?: string[];
  notes?: string;
}

export interface UpdateGoalStatusRequest {
  goal_id: string;
  expected_goal_id: string;
  status: GoalStatus;
  audit?: GoalAuditRowRequest[];
  recap?: string | null;
}

export interface UpdateGoalStatusResponse {
  goal: GoalRecord;
  snapshot: GoalSnapshot;
}

// --- Alpha Zoo types ---

export interface AlphaListParams {
  zoo?: string;
  theme?: string;
  universe?: string;
  limit?: number;
}

export interface AlphaSummary {
  id: string;
  zoo: string;
  theme: string[];
  universe: string[];
  nickname?: string;
  decay_horizon?: number | null;
  min_warmup_bars?: number | null;
  requires_sector?: boolean;
}

export interface AlphaListResponse {
  status: string;
  alphas: AlphaSummary[];
  total: number;
  returned: number;
  truncated: boolean;
}

export interface AlphaDetail {
  id: string;
  zoo: string;
  module_path?: string;
  meta: Record<string, unknown>;
}

export interface AlphaDetailResponse {
  status: string;
  alpha: AlphaDetail;
  source_code: string;
}

export interface AlphaBenchRequest {
  zoo: string;
  universe: string;
  period: string;
  top?: number;
}

export interface AlphaBenchTopRow {
  id: string;
  ic_mean: number;
  ir: number;
  theme: string[];
  formula_latex: string;
  category: "alive" | "reversed" | "dead";
}

export interface AlphaBenchResult {
  alive: number;
  reversed: number;
  dead: number;
  skipped?: number;
  top5_by_ir: AlphaBenchTopRow[];
  dead_examples: AlphaBenchTopRow[];
  by_theme: Record<string, { alive: number; reversed: number; dead: number }>;
}

export interface AlphaCompareRequest {
  alpha_ids: string[];
  universe: string;
  period: string;
  /** One of: ir | ic_mean | ic_positive_ratio | ic_count (default ir). */
  sort?: string;
}

export interface AlphaCompareRow {
  rank: number;
  id: string;
  zoo: string;
  ic_mean: number;
  ic_std: number;
  ir: number;
  ic_positive_ratio: number;
  ic_count: number;
  /** `delta_<sort>_vs_best` — gap to the top-ranked alpha on the active metric. */
  [deltaKey: string]: number | string;
}

export interface AlphaCompareSkip {
  id: string;
  reason: string;
}

export interface AlphaCompareResult {
  universe: string;
  period: string;
  sort: string;
  n_compared: number;
  n_skipped: number;
  winner: string;
  ranking: AlphaCompareRow[];
  skipped: AlphaCompareSkip[];
}

// --- Connector runtime channel types ---

/** One mandate profile inside a `mandate.proposal` event (SPEC Consent §1). */
export interface MandateProfile {
  ordinal: number;
  label: string;
  /** Concrete ticker list, or a structural universe descriptor (e.g. "tech_sector"). */
  universe: string[] | string;
  max_order_usd: number;
  daily_trade_cap: number;
  /** "none" for cash-only, otherwise a leverage descriptor/multiple. */
  leverage: string | number;
  instruments: string[];
  notes?: string;
}

/** Account block of a `mandate.proposal` event. */
export interface MandateProposalAccount {
  broker: string;
  type: string;
  funded_by: string;
}

/** Payload of the `mandate.proposal` SSE event (SPEC Consent §1). */
export interface MandateProposal {
  type?: string;
  proposal_id: string;
  session_id?: string;
  intent_normalized?: string;
  account?: MandateProposalAccount;
  ceilings_ref?: string;
  profiles: MandateProfile[];
  funding_note?: string;
  halt_note?: string;
  /** Present only when this proposal was triggered by a mandate breach (SPEC Consent §3). */
  reauth_for?: { breach_id?: string } | null;
}

/** Payload of the `mandate.committed` SSE event (SPEC Consent §1 COMMIT). */
export interface MandateCommitted {
  proposal_id?: string;
  mandate_id?: string;
  consent_record_id?: string;
  selected_ordinal?: number;
  broker?: string;
  /** Resolved limits, surfaced for the compact active-mandate badge. */
  max_order_usd?: number;
  daily_trade_cap?: number;
  expires_at?: string;
}

/** Payload of the `live.halted` SSE event (SPEC Consent §4). */
export interface LiveHalted {
  broker?: string | null;
  tripped_at?: string;
  by?: string;
  reason?: string;
}

/** Payload of the `live.action` SSE event (SPEC Consent §5 audit notify). */
export interface LiveAction {
  audit_id?: string;
  ts?: string;
  kind: string;
  intent_normalized?: string;
  outcome?: string;
  broker?: string;
  remote_tool?: string;
  error?: string | null;
}

export interface CommitMandateRequest {
  broker: string;
  proposal_id: string;
  selected_ordinal: number;
  /** Present only on the adjust path (SPEC Consent §3); null otherwise. */
  adjustments?: Record<string, unknown> | null;
  /** Explicit affirmative consent; the surface sets it on the user's click. */
  consent_ack: boolean;
  session_id?: string;
  account_ref?: string;
  lifetime_days?: number;
}

export interface CommitMandateResponse {
  mandate_id: string;
  consent_record_id: string;
  selected_ordinal?: number;
  broker?: string;
  max_order_usd?: number;
  daily_trade_cap?: number;
  expires_at?: string;
}

export interface HaltLiveResponse {
  halted: boolean;
  broker?: string | null;
  reason: string;
  sentinel: string;
}

export interface LiveAuthorizeRequest {
  broker: string;
}

export interface LiveAuthorizeResponse {
  broker: string;
  connector_profile: string;
  oauth_token_present: boolean;
  instruction: string;
  note?: string;
}

/** Mandate limits surfaced inside a `GET /live/status` broker entry (SPEC §7.5). */
export interface LiveMandateLimits {
  max_order_notional_usd?: number;
  max_total_exposure_usd?: number;
  max_leverage?: number;
  max_trades_per_day?: number;
  allowed_instruments?: string[];
  account_funding_usd?: number;
  [key: string]: unknown;
}

/** Active mandate block of a `GET /live/status` broker entry. */
export interface LiveMandateStatus {
  broker?: string;
  mandate_id?: string;
  account_ref?: string;
  created_at?: string;
  limits?: LiveMandateLimits;
  /** ISO timestamp the mandate auto-expires (SPEC §7.5 #7 proactive expiry). */
  expires_at?: string;
  expires_in_seconds?: number | null;
  expired?: boolean;
}

/** Runner liveness block of a `GET /live/status` broker entry (SPEC §7.5 #3). */
export interface LiveRunnerLiveness {
  broker?: string;
  alive: boolean;
  /** Unix epoch seconds of the last heartbeat tick; null if the runner never started. */
  last_tick?: number | string | null;
  last_tick_age_seconds?: number | null;
}

export interface LiveBrokerAuthStatus {
  broker: string;
  oauth_token_present: boolean;
  is_live_broker: boolean;
}

/** One broker entry in the `GET /live/status` response. */
export interface LiveBrokerStatus {
  auth: LiveBrokerAuthStatus;
  mandate?: LiveMandateStatus | null;
  runner: LiveRunnerLiveness;
  halted: boolean;
}

/** Response of `GET /live/status` (SPEC §7.5 runner status panel + C2). */
export interface LiveStatus {
  brokers: LiveBrokerStatus[];
  global_halted: boolean;
}

/** Response of `POST /live/runner/start|stop`. */
export interface LiveRunnerResponse {
  broker: string;
  started?: boolean;
  already_running?: boolean;
  stopped?: boolean;
  was_running?: boolean;
}

export interface MessageItem {
  message_id: string;
  session_id: string;
  role: string;
  content: string;
  created_at: string;
  linked_attempt_id?: string;
  metadata?: Record<string, unknown>;
}
