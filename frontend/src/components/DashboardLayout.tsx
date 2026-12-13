import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { NavLink, Link, useNavigate, useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { LayoutGrid, FileStack, ListChecks, Users, Settings, LogOut, Plus, Menu, X, Check, ChevronDown } from "lucide-react";
import { useAuth } from "../contexts/AuthContext.js";
import { logout } from "../lib/auth.js";
import { Button } from "./ui/Button.js";
import { Wordmark } from "./ui/Wordmark.js";
import { Badge } from "./ui/Badge.js";
import { InviteBanner } from "./InviteBanner.js";

const NAV_ITEMS = [
  { to: "/dashboard", label: "Overview", icon: LayoutGrid, end: true },
  { to: "/dashboard/forms", label: "Submissions", icon: FileStack },
  { to: "/dashboard/quiz", label: "Quizy", icon: ListChecks },
  { to: "/dashboard/team", label: "Team", icon: Users },
  { to: "/dashboard/settings", label: "Settings", icon: Settings },
];

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { owner, workspaces, activeWorkspace, setActiveWorkspaceId } = useAuth();
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);

  // Close the workspace switcher on outside tap/click or Escape.
  useEffect(() => {
    if (!switcherOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSwitcherOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [switcherOpen]);
  const navigate = useNavigate();
  const location = useLocation();
  const workspace = activeWorkspace;

  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  return (
    <>
      <div className="px-6 py-6">
        <Wordmark className="text-xl" />
      </div>

      <div className="px-4 mb-5" ref={switcherRef}>
        <button
          type="button"
          onClick={() => setSwitcherOpen((open) => !open)}
          aria-haspopup="true"
          aria-expanded={switcherOpen}
          className="w-full text-left rounded-control bg-stone-50 hover:bg-stone-100 px-3.5 py-2.5 min-h-[44px] transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-1"
        >
          <span className="text-2xs text-ink-400 uppercase tracking-wide flex items-center justify-between">
            Workspace
            <span className="normal-case font-medium text-primary-700 flex items-center gap-1">
              Switch
              <ChevronDown size={14} className={`transition-transform duration-fast ${switcherOpen ? "rotate-180" : ""}`} />
            </span>
          </span>
          <span className="flex items-center gap-2 mt-0.5">
            <span className="text-sm font-medium text-ink-900 truncate">{workspace?.name ?? "—"}</span>
            {workspace?.role && <Badge tone={workspace.role === "owner" ? "info" : "neutral"}>{workspace.role}</Badge>}
          </span>
        </button>

        <AnimatePresence initial={false}>
          {switcherOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="overflow-hidden"
            >
              <div className="mt-2 rounded-card border border-stone-200 bg-white p-1.5 shadow-lg shadow-ink-900/5" role="menu" aria-label="Switch workspace">
                <div className="max-h-64 overflow-y-auto">
                  {workspaces.map((ws) => {
                    const isCurrent = ws.id === workspace?.id;
                    return (
                      <button
                        key={ws.id}
                        type="button"
                        role="menuitem"
                        aria-current={isCurrent || undefined}
                        onClick={() => {
                          setActiveWorkspaceId(ws.id);
                          setSwitcherOpen(false);
                          onNavigate?.();
                          navigate("/dashboard");
                        }}
                        className={`w-full flex items-center gap-2.5 px-2.5 min-h-[44px] rounded-control text-left transition-colors duration-fast ${
                          isCurrent ? "bg-primary-50" : "hover:bg-stone-50"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 text-xs font-medium ${
                            isCurrent ? "bg-primary-700 text-white" : "bg-stone-100 text-ink-600"
                          }`}
                        >
                          {(ws.name.trim().slice(0, 1) || "?").toUpperCase()}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className={`block text-sm truncate ${isCurrent ? "font-semibold text-ink-900" : "font-medium text-ink-900"}`}>
                            {ws.name}
                          </span>
                          <span className="block text-xs text-ink-400 truncate">{ws.slug}{ws.role ? ` · ${ws.role}` : ""}</span>
                        </span>
                        {isCurrent && <Check size={16} className="text-primary-700 shrink-0" aria-label="Current workspace" />}
                      </button>
                    );
                  })}
                </div>
                <div className="border-t border-stone-100 mt-1.5 pt-1.5">
                  <Link
                    to="/workspaces"
                    onClick={() => { setSwitcherOpen(false); onNavigate?.(); }}
                    className="flex items-center gap-2.5 px-2.5 min-h-[44px] rounded-control text-sm font-medium text-ink-600 hover:bg-stone-50 hover:text-ink-900 transition-colors duration-fast"
                  >
                    <LayoutGrid size={16} className="shrink-0" /> All workspaces
                  </Link>
                  <Link
                    to="/onboarding"
                    onClick={() => { setSwitcherOpen(false); onNavigate?.(); }}
                    className="flex items-center gap-2.5 px-2.5 min-h-[44px] rounded-control text-sm font-medium text-primary-700 hover:bg-primary-50 transition-colors duration-fast"
                  >
                    <Plus size={16} className="shrink-0" /> Create new workspace
                  </Link>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <nav aria-label="Primary" className="flex-1 px-3 flex flex-col gap-0.5">
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => {
          const isActive = end ? location.pathname === to : location.pathname.startsWith(to);
          return (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={onNavigate}
              className="relative flex items-center gap-2.5 px-3 min-h-[44px] rounded-control text-sm font-medium transition-colors duration-fast"
            >
              {isActive && (
                <motion.span
                  layoutId="nav-active"
                  className="absolute inset-0 bg-primary-50 rounded-control"
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                />
              )}
              <span className={`relative flex items-center gap-2.5 ${isActive ? "text-primary-700" : "text-ink-600"}`}>
                <Icon size={18} />
                {label}
              </span>
            </NavLink>
          );
        })}
      </nav>

      <div className="px-3 pb-5">
        <button
          onClick={handleLogout}
          className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-control hover:bg-stone-50 transition-colors duration-fast text-left"
        >
          <div className="h-7 w-7 rounded-full bg-primary-700 text-white text-xs font-semibold flex items-center justify-center shrink-0">
            {(owner?.full_name ?? owner?.email ?? "?").slice(0, 1).toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-ink-900 truncate">{owner?.full_name ?? owner?.email}</p>
          </div>
          <LogOut size={16} className="text-ink-400 shrink-0" />
        </button>
      </div>
    </>
  );
}

export function DashboardLayout({ children, title, action }: { children: ReactNode; title: string; action?: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { activeWorkspace } = useAuth();
  const canPublish = activeWorkspace?.role !== "member";
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Close the off-canvas nav automatically on route change and lock scroll
  // while it's open, same pattern as the Modal primitive.
  useEffect(() => setMobileNavOpen(false), [location.pathname]);
  useEffect(() => {
    document.body.style.overflow = mobileNavOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileNavOpen]);

  return (
    <div className="min-h-screen bg-paper flex">
      <a
        href="#dashboard-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[200] focus:bg-primary-700 focus:text-white focus:px-4 focus:py-2 focus:rounded-control"
      >
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 border-r border-stone-200/70 bg-white flex-col h-screen sticky top-0">
        <SidebarContent />
      </aside>

      {/* Mobile off-canvas sidebar */}
      <AnimatePresence>
        {mobileNavOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 bg-panel-900/40 z-40 lg:hidden"
              onClick={() => setMobileNavOpen(false)}
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
              className="fixed inset-y-0 left-0 w-72 bg-white z-50 flex flex-col lg:hidden"
            >
              <button
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation"
                className="absolute top-4 right-3 text-ink-600 hover:text-ink-900 min-w-[44px] flex items-center justify-center"
              >
                <X size={18} />
              </button>
              <SidebarContent onNavigate={() => setMobileNavOpen(false)} />
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <div className="flex-1 min-w-0">
        <header className="flex items-center justify-between gap-3 px-4 sm:px-8 py-4 sm:py-6 border-b border-stone-200/70 bg-white/80 backdrop-blur-sm sticky top-0 z-10">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden text-ink-600 hover:text-ink-900 shrink-0 min-w-[44px] flex items-center justify-center"
            >
              <Menu size={20} />
            </button>
            <h1 className="text-lg sm:text-xl font-semibold text-ink-900 font-display truncate">{title}</h1>
          </div>
          <div className="shrink-0">
            {action ?? (canPublish ? (
              <Button size="md" onClick={() => navigate("/forms/new")}>
                <Plus size={16} /> <span className="hidden sm:inline">New Submission</span>
              </Button>
            ) : (
              <span className="text-xs text-ink-400 hidden sm:block">Member: view and review</span>
            ))}
          </div>
        </header>
        <motion.main
          id="dashboard-main"
          key={location.pathname}
          initial={{ opacity: 1, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
          className="px-4 sm:px-8 py-6 sm:py-8"
        >
          <InviteBanner />
          {children}
        </motion.main>
      </div>
    </div>
  );
}
