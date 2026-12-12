import { Component } from "react";
import type { ReactNode } from "react";
import { RefreshCw, Home } from "lucide-react";
import { Button } from "./ui/Button.js";
import { StatePage } from "./StatePage.js";

interface Props { children: ReactNode }
interface State { hasError: boolean }

/**
 * Crash page. Never a blank white screen: wordmark, plain words, reload
 * first, home second. A crash in one page must not look like Submitiv
 * itself disappeared.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: unknown, info: unknown) {
    console.error("[ErrorBoundary]", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <StatePage
          pose="error"
          title="Something went wrong on this page"
          description="This is our fault, not yours. Reloading usually fixes it. If it keeps happening, go home and try again in a moment."
          action={
            <Button size="lg" onClick={() => window.location.reload()}>
              <RefreshCw size={16} /> Reload this page
            </Button>
          }
          secondaryAction={
            <a
              href="/"
              className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-primary-700 hover:underline underline-offset-2"
            >
              <Home size={16} /> Go to Submitiv home
            </a>
          }
        />
      );
    }
    return this.props.children;
  }
}
