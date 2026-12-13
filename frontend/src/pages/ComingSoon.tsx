import { Link } from "react-router-dom";
import { Settings, ArrowLeft } from "lucide-react";
import { DashboardLayout } from "../components/DashboardLayout.js";
import { Card } from "../components/ui/Card.js";
import { Button } from "../components/ui/Button.js";
import { EmptyState } from "../components/EmptyState.js";

export function ComingSoon({ title }: { title: string }) {
  return (
    <DashboardLayout title={title} action={<span />}>
      <Card className="max-w-lg mx-auto">
        <EmptyState
          icon={<Settings size={20} />}
          title={`${title} is not ready yet`}
          description="This part is still being built. Submissions, Quizy, deadlines and review are available from the sidebar."
          action={
            <Link to="/dashboard">
              <Button variant="outline">
                <ArrowLeft size={16} /> Back to overview
              </Button>
            </Link>
          }
        />
      </Card>
    </DashboardLayout>
  );
}
