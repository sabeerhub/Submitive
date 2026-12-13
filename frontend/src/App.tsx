import { lazy, Suspense, useEffect, useState } from "react";
import { Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import { WifiOff } from "lucide-react";
import { useOnline } from "./hooks/useOnline.js";
import { SESSION_EXPIRED_EVENT } from "./lib/api.js";
import Landing from "./pages/Landing.js";
const Login = lazy(() => import("./pages/Login.js"));
const Register = lazy(() => import("./pages/Register.js"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword.js"));
const Onboarding = lazy(() => import("./pages/Onboarding.js"));
const WorkspaceList = lazy(() => import("./pages/WorkspaceList.js"));
const Dashboard = lazy(() => import("./pages/Dashboard.js"));
const Settings = lazy(() => import("./pages/dashboard/Settings.js"));
const FormBuilder = lazy(() => import("./pages/FormBuilder.js"));
const PublicSubmission = lazy(() => import("./pages/PublicSubmission.js"));
const SubmissionReceipt = lazy(() => import("./pages/SubmissionReceipt.js"));
const TrackSubmission = lazy(() => import("./pages/TrackSubmission.js"));
const TrackStatus = lazy(() => import("./pages/TrackStatus.js"));
const FormsList = lazy(() => import("./pages/dashboard/FormsList.js"));
const Team = lazy(() => import("./pages/dashboard/Team.js"));
const Quiz = lazy(() => import("./pages/dashboard/Quiz.js"));
const PublicQuiz = lazy(() => import("./pages/PublicQuiz.js"));
const InviteAccept = lazy(() => import("./pages/InviteAccept.js"));
const FormSubmissions = lazy(() => import("./pages/dashboard/FormSubmissions.js"));
const SubmissionDetail = lazy(() => import("./pages/dashboard/SubmissionDetail.js"));
const NotFound = lazy(() => import("./pages/NotFound.js"));
const Monitor = lazy(() => import("./pages/Monitor.js"));
import { ProtectedRoute } from "./components/ProtectedRoute.js";
import MaintenancePage from "./components/MaintenancePage.js";

interface SystemStatus {
  maintenance: { active: boolean; message: string; ends_at: string | null };
  announcement: { enabled: boolean; text: string };
}


const ROUTE_TITLES: Array<[RegExp, string]> = [
  [/^\/$/, "Submitiv — Submitted on time. With proof."],
  [/^\/login/, "Login — Submitiv"],
  [/^\/register/, "Create your account — Submitiv"],
  [/^\/forgot-password/, "Reset your password — Submitiv"],
  [/^\/track/, "Track your submission — Submitiv"],
  [/^\/s\//, "Submit — Submitiv"],
  [/^\/quiz\//, "Quizy — Submitiv"],
  [/^\/dashboard\/quiz/, "Quizy — Submitiv"],
  [/^\/dashboard\/team/, "Team — Submitiv"],
  [/^\/dashboard\/settings/, "Settings — Submitiv"],
  [/^\/dashboard\/forms/, "Submissions — Submitiv"],
  [/^\/dashboard/, "Overview — Submitiv"],
  [/^\/forms/, "Submission builder — Submitiv"],
  [/^\/workspaces/, "Your workspaces — Submitiv"],
  [/^\/onboarding/, "Name your workspace — Submitiv"],
  [/^\/invite\//, "Workspace invitation — Submitiv"],
  [/^\/monitor/, "Login — Submitiv"],
];

const PROTECTED_PREFIXES = ["/dashboard", "/forms", "/workspaces", "/onboarding", "/monitor"];

let statusCache: {at:number;data:SystemStatus|null}|null=null;
export default function App() {
  const online = useOnline();
  const location = useLocation();
  const navigate = useNavigate();
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);

  useEffect(() => {
    const base = (import.meta.env.VITE_API_BASE_URL ?? "/api").replace(/\/+$/, "");
    if (statusCache && Date.now()-statusCache.at < 60000) { setSystemStatus(statusCache.data); return; }
    fetch(`${base}/system/status`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { statusCache={at:Date.now(),data:data as SystemStatus|null}; setSystemStatus(statusCache.data); })
      .catch(() => setSystemStatus(null));
  }, [location.pathname]);


  useEffect(() => {
    const match = ROUTE_TITLES.find(([pattern]) => pattern.test(location.pathname));
    document.title = match ? match[1] : "Submitiv — Submitted on time. With proof.";
  }, [location.pathname]);

  // Session expired mid-work: send the person to login and bring them
  // straight back to the page they were on after signing in again.
  useEffect(() => {
    const onExpired = () => {
      if (PROTECTED_PREFIXES.some((prefix) => location.pathname.startsWith(prefix))) {
        navigate("/login", { replace: true, state: { from: location, reason: "session-expired" } });
      }
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, [location, navigate]);

  return (
    <>
      {!online && (
        <div
          role="alert"
          className="fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-2 bg-ink-900 px-4 py-2.5 text-center text-sm font-medium text-white"
        >
          <WifiOff size={16} aria-hidden="true" />
          You are offline. What you entered is kept — reconnect, then try again.
        </div>
      )}
    {systemStatus?.maintenance.active &&
      !location.pathname.startsWith("/monitor") &&
      !location.pathname.startsWith("/login") ? (
      <MaintenancePage message={systemStatus.maintenance.message} endsAt={systemStatus.maintenance.ends_at} />
    ) : (
    <>
    {systemStatus?.announcement.enabled && !location.pathname.startsWith("/monitor") && (
      <div role="status" className="bg-ink-900 px-4 py-2.5 text-center text-sm font-medium text-white">
        {systemStatus.announcement.text}
      </div>
    )}
    <Suspense fallback={<div className="mx-auto max-w-2xl px-4 py-16" aria-label="Loading"><div className="h-8 w-40 animate-pulse rounded bg-stone-100"/><div className="mt-6 h-40 animate-pulse rounded-card bg-stone-100"/></div>}>
    <Routes>
      {/* Marketing + auth */}
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />

      {/* Public submission experience — no auth, ever */}
      <Route path="/s/:slug" element={<PublicSubmission />} />
      <Route path="/s/:slug/receipt/:submissionId" element={<SubmissionReceipt />} />
      <Route path="/track" element={<TrackSubmission />} />
      <Route path="/track/status" element={<TrackStatus />} />
      <Route path="/quiz/:slug" element={<PublicQuiz />} />
      <Route path="/invite/:token" element={<InviteAccept />} />

      {/* Onboarding */}
      <Route
        path="/onboarding"
        element={
          <ProtectedRoute requireWorkspace={false}>
            <Onboarding />
          </ProtectedRoute>
        }
      />

      {/* Owner dashboard */}
      <Route path="/workspaces" element={<ProtectedRoute><WorkspaceList /></ProtectedRoute>} />
      <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
      <Route path="/dashboard/forms" element={<ProtectedRoute><FormsList /></ProtectedRoute>} />
      <Route path="/dashboard/forms/:id" element={<ProtectedRoute><FormSubmissions /></ProtectedRoute>} />
      <Route path="/dashboard/quiz" element={<ProtectedRoute><Quiz /></ProtectedRoute>} />
      <Route path="/dashboard/templates" element={<Navigate to="/dashboard/quiz" replace />} />
      <Route path="/dashboard/team" element={<ProtectedRoute><Team /></ProtectedRoute>} />
      <Route path="/dashboard/settings" element={<ProtectedRoute><Settings /></ProtectedRoute>} />
      <Route
        path="/dashboard/forms/:id/submissions/:submissionId"
        element={<ProtectedRoute><SubmissionDetail /></ProtectedRoute>}
      />

      {/* Submission Builder */}
      <Route path="/forms/new" element={<ProtectedRoute><FormBuilder /></ProtectedRoute>} />
      <Route path="/forms/:id/edit" element={<ProtectedRoute><FormBuilder /></ProtectedRoute>} />

      <Route path="/monitor/*" element={<ProtectedRoute requireWorkspace={false}><Monitor /></ProtectedRoute>} />

      <Route path="*" element={<NotFound />} />
    </Routes>
    </Suspense>
    </>
    )}
    </>
  );
}
