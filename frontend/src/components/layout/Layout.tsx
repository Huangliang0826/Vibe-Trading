import { useEffect, useState } from "react";
import { Link, Outlet, useLocation, useSearchParams } from "react-router-dom";
import { Moon, Sun, Plus, Trash2, Pencil, MessageSquare, ChevronsLeft, ChevronsRight, Settings, Loader2, LayoutDashboard, Radar, LineChart, Cpu, ChevronDown, ChevronRight, FileSearch, Briefcase, Menu, X, Newspaper, GraduationCap, Sprout, ClipboardList } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDarkMode } from "@/hooks/useDarkMode";
import { useApiHealth } from "@/hooks/useApiHealth";
import { api, type SessionItem } from "@/lib/api";
import { useAgentStore } from "@/stores/agent";
import { ConnectionBanner } from "@/components/layout/ConnectionBanner";
import { analyticsSessionId, trackProductEvent } from "@/lib/analytics";
import { APP_VERSION } from "@/lib/version";

const SHOW_HSTECH_NAV = false;
// Moved into 设置 → 机会扫描; the /scanner route stays for deep links.
const SHOW_SCANNER_NAV = false;

const NAV = [
  { to: "/overview", icon: LayoutDashboard, label: "总览" },
  { to: "/plan", icon: ClipboardList, label: "投资计划" },
  { to: "/growth", icon: Sprout, label: "个人成长" },
  { to: "/paper-trading", icon: Briefcase, label: "模拟盘" },
  { to: "/forecast", icon: LineChart, label: "走势预测" },
  { to: "/hstech", icon: Cpu, label: "恒生科技", hidden: !SHOW_HSTECH_NAV },
  { to: "/scanner", icon: Radar, label: "机会扫描", hidden: !SHOW_SCANNER_NAV },
  { to: "/news-center", icon: Newspaper, label: "新闻中心" },
  { to: "/research-analysis", icon: FileSearch, label: "投研分析" },
  { to: "/learning", icon: GraduationCap, label: "量化学习" },
  { to: "/settings", icon: Settings, label: "设置" },
];

function BrandMark({ small = false }: { small?: boolean }) {
  return (
    <span className={cn("brand-mark-relief", small && "brand-mark-relief-sm")}>
      <img src="/logo.png" alt="Alpha Mind logo" className="brand-mark-image" />
    </span>
  );
}

export function Layout() {
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const { dark, toggle } = useDarkMode();
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const sseStatus = useAgentStore(s => s.sseStatus);
  const sseRetryAttempt = useAgentStore(s => s.sseRetryAttempt);
  const { status: apiStatus, retry: retryApi } = useApiHealth();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("qa-sidebar") === "collapsed");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sessionsCollapsed, setSessionsCollapsed] = useState(() => localStorage.getItem("qa-sessions") !== "expanded");
  const compactSidebar = collapsed && !mobileOpen;

  const activeSessionId = searchParams.get("session");
  const streamingSessionId = useAgentStore(s => s.streamingSessionId);

  useEffect(() => {
    localStorage.setItem("qa-sidebar", collapsed ? "collapsed" : "expanded");
  }, [collapsed]);

  useEffect(() => {
    localStorage.setItem("qa-sessions", sessionsCollapsed ? "collapsed" : "expanded");
  }, [sessionsCollapsed]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    const route = `/${pathname.split("/").filter(Boolean)[0] || "overview"}`;
    trackProductEvent({
      feature: route.slice(1),
      action: "page_view",
      outcome: "success",
      sessionId: analyticsSessionId(route),
      metadata: { route },
    });
  }, [pathname]);

  const loadSessions = () => {
    api.listSessions()
      .then((list) => setSessions(Array.isArray(list) ? list : []))
      .catch(() => {})
      .finally(() => setSessionsLoading(false));
  };

  // Load sessions on mount. Also refresh when navigating TO /agent or when
  // the active session changes (covers new session creation from Agent).
  const isAgentPage = pathname.startsWith("/agent");
  useEffect(() => { loadSessions(); }, [isAgentPage, activeSessionId]);

  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const deleteSession = async (sid: string) => {
    try {
      await api.deleteSession(sid);
      setSessions((prev) => prev.filter((s) => s.session_id !== sid));
    } catch { /* ignore */ }
    setDeleteTarget(null);
  };

  const renameSession = async (sid: string) => {
    if (!renameValue.trim()) { setRenameTarget(null); return; }
    try {
      await api.renameSession(sid, renameValue.trim());
      setSessions((prev) => prev.map((s) => s.session_id === sid ? { ...s, title: renameValue.trim() } : s));
    } catch { /* ignore */ }
    setRenameTarget(null);
  };

  return (
    <div className="relative flex h-screen">
      {mobileOpen && (
        <button
          type="button"
          aria-label="关闭导航遮罩"
          className="fixed inset-0 z-40 bg-black/30 md:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}
      {/* Sidebar */}
      <aside className={cn(
        "fixed inset-y-0 left-0 z-50 flex shrink-0 flex-col border-r border-border/80 bg-card/95 shadow-[10px_0_35px_rgba(32,57,58,0.035)] backdrop-blur-xl transition-all duration-200 md:static md:z-auto md:translate-x-0 dark:shadow-none",
        mobileOpen ? "translate-x-0" : "-translate-x-full",
        compactSidebar ? "w-14" : "w-[248px]"
      )}>
        {/* Brand */}
        <div className={cn(compactSidebar ? "flex justify-center px-2 py-5" : "flex items-center gap-2 px-5 pb-5 pt-7")}>
          <Link to="/overview" onClick={() => setMobileOpen(false)} className={cn("flex min-w-0 flex-1 items-center text-base tracking-tight", compactSidebar ? "justify-center" : "gap-3")}>
            <BrandMark small={compactSidebar} />
            {!compactSidebar && <span className="truncate brand-wordmark text-[20px]">Alpha Mind</span>}
          </Link>
          {!compactSidebar && (
            <button type="button" aria-label="关闭导航" className="p-1 text-muted-foreground md:hidden" onClick={() => setMobileOpen(false)}>
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Nav */}
        <nav className={cn("space-y-1.5", compactSidebar ? "px-1.5" : "px-4 pb-4 pt-1")}>
          {NAV.filter((item) => !("hidden" in item && item.hidden)).map(({ to, icon: Icon, label }) => {
            const text = label;
            return (
              <Link
                key={to}
                to={to}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "flex h-11 items-center rounded-xl text-sm font-medium transition-[color,background-color,box-shadow]",
                  compactSidebar ? "justify-center px-2" : "gap-3 px-4",
                  (to === "/" ? pathname === "/" : pathname.startsWith(to))
                    ? "bg-accent/10 text-accent shadow-[inset_0_0_0_1px_hsl(var(--accent)/0.04)] dark:bg-primary/15 dark:text-primary"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                )}
                title={compactSidebar ? text : undefined}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
                {!compactSidebar && text}
              </Link>
            );
          })}
        </nav>

        {/* Sessions — hidden when collapsed */}
        {!compactSidebar && (
          <div className={cn("mx-4 mt-2 flex flex-col border-t border-border/70", sessionsCollapsed ? "shrink-0" : "flex-1 overflow-auto")}>
            <div className="flex items-center justify-between px-1 py-3">
              <button
                onClick={() => setSessionsCollapsed((v) => !v)}
                className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
              >
                {sessionsCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                <MessageSquare className="h-3.5 w-3.5" />
                对话记录
              </button>
              <Link
                to="/agent"
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                title="New Chat"
              >
                <Plus className="h-3.5 w-3.5" />
              </Link>
            </div>

            {!sessionsCollapsed && <div className="space-y-1 overflow-auto pb-2 flex-1">
              {sessionsLoading ? (
                <div className="space-y-1.5 px-2 py-1">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-7 rounded-md bg-muted/50 animate-pulse" />
                  ))}
                </div>
              ) : sessions.length === 0 ? (
                <p className="px-3 py-2 text-xs text-muted-foreground/60">暂无对话</p>
              ) : null}
              {sessions.map((s) => {
                const isActive = s.session_id === activeSessionId;
                const isDeleting = deleteTarget === s.session_id;
                const isRenaming = renameTarget === s.session_id;
                return (
                  <div key={s.session_id} className="group relative flex items-center">
                    {isRenaming ? (
                      <input
                        autoFocus
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") renameSession(s.session_id); if (e.key === "Escape") setRenameTarget(null); }}
                        onBlur={() => renameSession(s.session_id)}
                        className="flex-1 min-w-0 pl-3 pr-2 py-1 rounded-md text-xs border border-primary bg-background outline-none"
                      />
                    ) : (
                      <Link
                        to={`/agent?session=${s.session_id}`}
                        className={cn(
                          "flex-1 min-w-0 pl-3 pr-14 py-1.5 rounded-md text-xs transition-colors truncate block border-l-2",
                          isActive
                            ? "border-l-primary bg-primary/10 text-primary font-medium"
                            : "border-l-transparent text-muted-foreground hover:bg-muted hover:text-foreground"
                        )}
                        title={s.title || s.session_id}
                      >
                        <span className="flex items-center gap-1.5">
                          {streamingSessionId === s.session_id ? (
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-primary" />
                          ) : (
                            <span className={cn(
                              "h-1.5 w-1.5 rounded-full shrink-0",
                              isActive ? "bg-primary/70" : "bg-muted-foreground/40"
                            )} />
                          )}
                          {s.title || s.session_id.slice(0, 16)}
                        </span>
                      </Link>
                    )}
                    {!isRenaming && isDeleting ? (
                      <div className="absolute right-0.5 flex items-center gap-0.5">
                        <button onClick={() => deleteSession(s.session_id)} className="p-1 text-danger hover:bg-danger/10 rounded text-[10px] font-medium">确认</button>
                        <button onClick={() => setDeleteTarget(null)} className="p-1 text-muted-foreground hover:bg-muted rounded text-[10px]">取消</button>
                      </div>
                    ) : !isRenaming ? (
                      <div className="absolute right-1 opacity-0 group-hover:opacity-100 flex items-center gap-0.5 transition-opacity">
                        <button
                          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setRenameTarget(s.session_id); setRenameValue(s.title || ""); }}
                          className="p-1 text-muted-foreground hover:text-foreground rounded"
                          title="重命名"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setDeleteTarget(s.session_id); }}
                          className="p-1 text-muted-foreground hover:text-danger rounded"
                          title="删除"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>}
          </div>
        )}

        {/* Spacer when collapsed */}
        {compactSidebar && <div className="flex-1" />}

        {/* Footer */}
        <div className={cn("border-t border-border/70", compactSidebar ? "mx-1.5 p-1.5 flex flex-col items-center gap-1" : "mx-4 px-1 py-4 space-y-2")}>
          {compactSidebar ? (
            <>
              <button onClick={toggle} className="p-1.5 text-muted-foreground hover:text-foreground rounded transition-colors" title={dark ? "亮色" : "暗色"}>
                {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              </button>
              <button onClick={() => setCollapsed(false)} className="p-1.5 text-muted-foreground hover:text-foreground rounded transition-colors" title="展开">
                <ChevronsRight className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <button
                  onClick={toggle}
                  className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                  {dark ? "亮色" : "暗色"}
                </button>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setCollapsed(true)}
                    className="p-1 text-muted-foreground hover:text-foreground rounded transition-colors"
                    title="收起"
                  >
                    <ChevronsLeft className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <p className="text-xs text-muted-foreground/60">{APP_VERSION}</p>
            </>
          )}
        </div>
      </aside>

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex h-14 shrink-0 items-center gap-3 border-b border-border/70 bg-card/90 px-4 backdrop-blur-xl md:hidden">
          <button type="button" aria-label="打开导航" className="p-1.5 text-muted-foreground" onClick={() => setMobileOpen(true)}>
            <Menu className="h-5 w-5" />
          </button>
          <Link to="/overview" className="flex min-w-0 items-center gap-2 font-semibold">
            <BrandMark small />
            <span className="truncate brand-wordmark text-lg">Alpha Mind</span>
          </Link>
        </div>
        <ConnectionBanner
          status={sseStatus}
          retryAttempt={sseRetryAttempt}
          apiStatus={apiStatus}
          onRetryApi={() => void retryApi()}
        />
        <main className="flex-1 overflow-auto">
          <div className="flex min-h-full flex-col">
            <div className="flex-1">
              <Outlet />
            </div>
            <footer className="mt-10 flex flex-col items-center gap-1.5 pb-6">
              <div className="flex items-center gap-2.5">
                <BrandMark small />
                <span className="brand-wordmark text-sm">Alpha Mind</span>
              </div>
              <p className="text-[11px] text-muted-foreground/70">
                Copyright © 2026 Liang Huang. All rights reserved.
              </p>
            </footer>
          </div>
        </main>
      </div>
    </div>
  );
}
