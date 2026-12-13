import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FileStack, Clock, PlusCircle, Copy, Share2 } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout.js";
import { Card } from "../../components/ui/Card.js";
import { Button } from "../../components/ui/Button.js";
import { EmptyState } from "../../components/EmptyState.js";
import { ErrorState } from "../../components/ui/ErrorState.js";
import { SkeletonRows } from "../../components/ui/Skeleton.js";
import { StatusBadge } from "../../components/ui/Badge.js";
import { Tooltip } from "../../components/ui/Tooltip.js";
import { useAuth } from "../../contexts/AuthContext.js";
import { useToast } from "../../contexts/ToastContext.js";
import { api } from "../../lib/api.js";
import type { FormSummary } from "../../types/domain.js";
import { ShareFlyerDialog } from "../../components/ShareFlyerDialog.js";

export default function FormsList() {
  const { activeWorkspace } = useAuth();
  const workspace = activeWorkspace;
  const toast = useToast();
  const [forms, setForms] = useState<FormSummary[] | null>(null);
  const [shareForm, setShareForm] = useState<FormSummary | null>(null);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(() => {
    if (!workspace) return;
    setLoadError(false);
    api
      .get<{ forms: FormSummary[] }>(`/forms/manage?workspace_id=${workspace.id}`)
      .then((res) => setForms(res.forms))
      .catch(() => setLoadError(true));
  }, [workspace]);

  useEffect(load, [load]);

  const copyLink = (slug: string) => {
    navigator.clipboard.writeText(`${location.origin}/s/${slug}`);
    toast.show("Link copied to clipboard");
  };

  return (
    <DashboardLayout title="Submissions">
      <Card>
        {loadError ? (
          <ErrorState
            title="Your submission forms could not load"
            description="This does not mean they are gone. Check your connection, then try again."
            action={<Button onClick={load}>Try again</Button>}
          />
        ) : forms === null ? (
          <SkeletonRows count={4} height="h-16" />
        ) : forms.length === 0 ? (
          <EmptyState
            icon={<FileStack size={20} />}
            title="No submission forms yet"
            description="Create your first form to start collecting submissions with a deadline, a shareable link, and automatic locking."
            action={
              <Link to="/forms/new">
                <Button><PlusCircle size={16} /> Create your first submission</Button>
              </Link>
            }
          />
        ) : (
          <div className="divide-y divide-stone-100">
            {forms.map((form) => (
              <Link
                key={form.id}
                to={`/dashboard/forms/${form.id}`}
                className="flex items-center justify-between py-4 hover:bg-stone-50 -mx-6 px-6 transition-colors duration-fast"
              >
                <div>
                  <p className="font-medium text-ink-900">{form.title}</p>
                  <p className="text-xs text-ink-400 flex items-center gap-1.5 mt-1">
                    <Clock size={14} />
                    {form.closes_at ? `Closes ${new Date(form.closes_at).toLocaleString()}` : "No deadline"}
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <Tooltip label="Share flyer + link">
                    <button
                      onClick={(e) => {
                        e.preventDefault();
                        setShareForm(form);
                      }}
                      aria-label={`Share flyer and link for ${form.title}`}
                      className="text-ink-400 hover:text-ink-900 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center"
                    >
                      <Share2 size={16} />
                    </button>
                  </Tooltip>
                  <Tooltip label="Copy link">
                    <button
                      onClick={(e) => {
                        e.preventDefault();
                        copyLink(form.slug);
                      }}
                      aria-label={`Copy submission link for ${form.title}`}
                      className="text-ink-400 hover:text-ink-900 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center"
                    >
                      <Copy size={16} />
                    </button>
                  </Tooltip>
                  <StatusBadge status={form.status} />
                </div>
              </Link>
            ))}
          </div>
        )}
      </Card>
      <ShareFlyerDialog form={shareForm} open={!!shareForm} onClose={() => setShareForm(null)} />
    </DashboardLayout>
  );
}
