import { Link } from "react-router-dom";
import { Search } from "lucide-react";
import { Button } from "../components/ui/Button.js";
import { StatePage } from "../components/StatePage.js";

export default function NotFound() {
  return (
    <StatePage
      pose="lost"
      title="This page does not exist"
      description="The link may be old, or one letter may be wrong. Check the link, or start again from the home page."
      action={
        <Link to="/">
          <Button size="lg">Go to Submitiv home</Button>
        </Link>
      }
      secondaryAction={
        <Link
          to="/track"
          className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-primary-700 hover:underline underline-offset-2"
        >
          <Search size={16} /> Track a submission instead
        </Link>
      }
    />
  );
}
