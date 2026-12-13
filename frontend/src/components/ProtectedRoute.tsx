import { Navigate, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useAuth } from "../contexts/AuthContext.js";
import { Skeleton } from "./ui/Skeleton.js";
import { StatePage } from "./StatePage.js";
import { Button } from "./ui/Button.js";

export function ProtectedRoute({ children, requireWorkspace = true, loginPath = "/login" }: { children: ReactNode; requireWorkspace?: boolean; loginPath?: string }) {
  const { firebaseUser, workspaces, loading, loadError, refreshOwner } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen bg-paper flex">
        <div className="hidden lg:flex w-64 shrink-0 border-r border-stone-200/70 bg-white flex-col p-4 gap-2">
          <Skeleton className="h-8 w-28 mb-4" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
        <div className="flex-1 p-4 sm:p-8">
          <Skeleton className="h-8 w-48 mb-6" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
          <Skeleton className="h-56 mt-5" />
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return <Navigate to={loginPath} state={{ from: location }} replace />;
  }

  if (loadError && workspaces.length === 0) {
    return (
      <StatePage
        pose="offline"
        title="We could not load your workspace"
        description="You are still signed in — this is a connection problem, not a lost account. Check your connection, then try again."
        action={<Button size="lg" onClick={() => refreshOwner()}>Try again</Button>}
      />
    );
  }

  if (requireWorkspace && workspaces.length === 0) {
    return <Navigate to="/onboarding" replace />;
  }

  return <>{children}</>;
}
