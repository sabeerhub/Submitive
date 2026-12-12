import { useEffect } from "react";
import { Routes, Route, useLocation, useNavigate } from "react-router-dom";
import { WifiOff } from "lucide-react";
import { useOnline } from "./hooks/useOnline.js";
import { SESSION_EXPIRED_EVENT } from "./lib/api.js";
import Landing from "./pages/Landing.js";
import Login from "./pages/Login.js";
import Register from "./pages/Register.js";
import ForgotPassword from "./pages/ForgotPassword.js";
import Onboarding from "./pages/Onboarding.js";
import WorkspaceList from "./pages/WorkspaceList.js";
import Dashboard from "./pages/Dashboard.js";
import { ComingSoon } from "./pages/ComingSoon.js";
import FormBuilder from "./pages/FormBuilder.js";
import PublicSubmission from "./pages/PublicSubmission.js";
import SubmissionReceipt from "./pages/SubmissionReceipt.js";
import TrackSubmission from "./pages/TrackSubmission.js";
import TrackStatus from "./pages/TrackStatus.js";
import FormsList from "./pages/dashboard/FormsList.js";
import Team from "./pages/dashboard/Team.js";
import Templates from "./pages/dashboard/Templates.js";
import FormSubmissions from "./pages/dashboard/FormSubmissions.js";
import SubmissionDetail from "./pages/dashboard/SubmissionDetail.js";
import NotFound from "./pages/NotFound.js";
import { ProtectedRoute } from "./components/ProtectedRoute.js";

const PROTECTED_PREFIXES = ["/dashboard", "/forms", "/workspaces", "/onboarding"];

export default function App() {
  const online = useOnline();
  const location = useLocation();
  const navigate = useNavigate();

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
      <Route path="/dashboard/templates" element={<ProtectedRoute><Templates /></ProtectedRoute>} />
      <Route path="/dashboard/team" element={<ProtectedRoute><Team /></ProtectedRoute>} />
      <Route path="/dashboard/settings" element={<ProtectedRoute><ComingSoon title="Settings" /></ProtectedRoute>} />
      <Route
        path="/dashboard/forms/:id/submissions/:submissionId"
        element={<ProtectedRoute><SubmissionDetail /></ProtectedRoute>}
      />

      {/* Submission Builder */}
      <Route path="/forms/new" element={<ProtectedRoute><FormBuilder /></ProtectedRoute>} />
      <Route path="/forms/:id/edit" element={<ProtectedRoute><FormBuilder /></ProtectedRoute>} />

      <Route path="*" element={<NotFound />} />
    </Routes>
    </>
  );
}
