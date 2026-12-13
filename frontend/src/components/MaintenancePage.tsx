import { Wordmark } from "./ui/Wordmark.js";
import { ClockCharacter } from "./ui/ClockCharacter.js";

/** Premium public maintenance page: quiet, one message, no clutter. */
export default function MaintenancePage({
  message,
  endsAt,
}: {
  message: string;
  endsAt?: string | null;
}) {
  const back = endsAt
    ? new Date(endsAt).toLocaleString("en-NG", {
        weekday: "short", day: "numeric", month: "short",
        hour: "numeric", minute: "2-digit",
      })
    : null;
  return (
    <main className="flex min-h-screen flex-col bg-white px-6 py-8 text-ink-900">
      <header className="mx-auto w-full max-w-2xl">
        <Wordmark className="text-xl" />
      </header>
      <section className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-start justify-center py-16">
        <ClockCharacter pose="closed" size={112} />
        <p className="mt-8 text-xs font-medium uppercase tracking-[0.14em] text-primary-700">
          Maintenance
        </p>
        <h1 className="mt-3 font-display text-4xl font-medium leading-tight tracking-tight sm:text-5xl">
          Back soon.
        </h1>
        <p className="mt-4 max-w-md text-base leading-7 text-ink-600">{message}</p>
        {back && (
          <p className="mt-6 border-t border-stone-100 pt-5 text-sm text-ink-600">
            Expected back <span className="font-medium text-ink-900">{back}</span>
          </p>
        )}
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-8 min-h-[48px] rounded-control bg-primary-600 px-6 text-sm font-medium text-white transition-colors hover:bg-primary-700"
        >
          Try again
        </button>
      </section>
      <footer className="mx-auto w-full max-w-2xl border-t border-stone-100 pt-5">
        <p className="text-xs text-ink-400">Submitted on time. With proof.</p>
      </footer>
    </main>
  );
}
