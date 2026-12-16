import { useState } from "react";
import { Link } from "react-router-dom";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
  BadgeCheck,
  ClipboardCheck,
  Clock3,
  KeyRound,
  Link2,
  ListChecks,
  Menu,
  Printer,
  ReceiptText,
  Search,
  Shuffle,
  Timer,
  Upload,
  Users,
  X,
} from "lucide-react";
import { Button } from "../components/ui/Button.js";
import { Wordmark } from "../components/ui/Wordmark.js";

/**
 * Landing — MotionSites free template "Quantum Lucid" structure adapted
 * with Submitiv's real details: floating ink pill nav, centered hero on
 * white, solid red field below with three plain proof points.
 * Red #DC2626 / ink #1A0508 / white only, design-rule weights, no
 * gradients, glow, fake metrics or clutter. Mobile nav is a hamburger
 * icon inside the pill. Subtle rise motion, reduced-motion safe, content
 * visible immediately.
 */

const NAV_LINKS = [
  { href: "#product", label: "Product" },
  { href: "#use-cases", label: "Use cases" },
  { href: "#quizy", label: "Quizy" },
  { href: "#faq", label: "FAQ" },
];

const PRODUCT_FEATURES = [
  {
    icon: Link2,
    name: "One link to collect",
    text: "Create a submission request and share one link or a QR flyer. Submitters need no account.",
  },
  {
    icon: Clock3,
    name: "Server deadline",
    text: "The server closes the link at the exact time you set, in your timezone. A changed phone clock changes nothing.",
  },
  {
    icon: ReceiptText,
    name: "Receipt and reference",
    text: "Every successful submission gets a unique reference code and a receipt. Proof, instantly.",
  },
  {
    icon: Search,
    name: "Tracking for submitters",
    text: "With the reference code plus email or registration number, submitters follow status, feedback and marks.",
  },
  {
    icon: ClipboardCheck,
    name: "Review and grading",
    text: "Review, request corrections, reject with a reason, or grade with a score. Every decision is recorded.",
  },
  {
    icon: Users,
    name: "Team roles",
    text: "Owner, Admin and Member. Invite by email, control who publishes, reviews and manages people.",
  },
];

const QUIZY_FEATURES = [
  {
    icon: Upload,
    name: "Upload up to 5 files",
    text: "Slide files from 3 or 4 lectures, or paste text. PDF and PPTX read on the lecturer's device.",
  },
  {
    icon: ListChecks,
    name: "Two AI, lecturer approval",
    text: "Groq drafts first, Gemini is the backup. The lecturer reviews and approves every question before publishing.",
  },
  {
    icon: Shuffle,
    name: "Shuffled for every student",
    text: "Question and option order differ for each student. The answer key never reaches the student's phone.",
  },
  {
    icon: KeyRound,
    name: "Registration number only",
    text: "One attempt per registration number. Submitted means submitted, no re-quiz.",
  },
  {
    icon: Timer,
    name: "Server timer, auto-submit",
    text: "Lecturer sets the start window and duration. When time finishes, saved answers submit automatically.",
  },
  {
    icon: Printer,
    name: "Score now, print after close",
    text: "Score shows immediately. Answers and explanations print for revision only after the quiz closes for everyone.",
  },
];

const USE_CASES = [
  { name: "Assignments", text: "Class work collected by one link, marked with feedback students can track." },
  { name: "Project review", text: "Final-year projects and proposals, submitted on time and reviewed in one place." },
  { name: "Organisation work", text: "Reports, documents and approvals with proof of who submitted what, when." },
  { name: "Recruitment", text: "CVs and application documents from candidates. No account, no lost email." },
  { name: "NGOs and events", text: "Applications and entries under a deadline nobody can argue with." },
  { name: "Quizy class quizzes", text: "Slides become a shuffled, server-timed quiz. Instant score, class list ready." },
];

const FAQS: { id?: string; q: string; a: string }[] = [
  {
    q: "Do submitters need an account?",
    a: "No. They open your link, submit, and keep their reference code. With that code they track status, feedback and marks.",
  },
  {
    q: "Can someone cheat the deadline by changing their phone clock?",
    a: "No. The server enforces the deadline in the timezone you set. The phone clock does not matter.",
  },
  {
    q: "How do submitters track feedback and marks?",
    a: "Open Track submission and enter the reference code plus the email or registration number used. Status, lecturer comments, correction requests and the mark appear on one page.",
  },
  {
    q: "How does review and grading work?",
    a: "The lecturer or team reviews each submission, then marks it reviewed with an optional score, needs correction with guidance, or rejected with a reason. The submitter sees the decision by tracking.",
  },
  {
    q: "How does Quizy work?",
    a: "Upload up to 5 slide files or paste text. AI drafts MCQ and True/False questions, you approve every one, students enter their registration number only, questions and options shuffle for every student, the server keeps time and auto-submits when it finishes, and the score shows instantly.",
  },
  {
    q: "Who can work in my workspace?",
    a: "Invite your team by email. Owner has full control, Admin can publish and invite, Member can view and review. Nobody outside the workspace sees its submissions.",
  },
  {
    q: "Is Submitiv free?",
    a: "Free to start, no credit card. Paid plans come later, only when Submitiv earns them.",
  },
  {
    id: "faq-privacy",
    q: "What happens to submitted files and data?",
    a: "Submissions stay inside the workspace that collected them. Only its team can review them, and submitters see only their own status with their reference code.",
  },
  {
    id: "faq-terms",
    q: "What are the rules for using Submitiv?",
    a: "Use Submitiv for real submissions and quizzes you have the right to run. Deadlines, one-attempt rules and review decisions are enforced by the server for everyone equally.",
  },
];

function rise(reduced: boolean | null, delay: number) {
  return {
    initial: { opacity: 1, y: reduced ? 0 : 10 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.55, delay, ease: [0.16, 1, 0.3, 1] as const },
  };
}

export default function Landing() {
  const [menuOpen, setMenuOpen] = useState(false);
  const reduced = useReducedMotion();

  return (
    <div className="min-h-screen bg-white text-ink-900 overflow-x-clip">
      {/* Approved hero: solid red field, one promise, one CTA, dashboard proof */}
      <section className="bg-primary-600 text-white">
        <header className="max-w-[1200px] mx-auto px-5 sm:px-8 h-[72px] flex items-center relative z-30">
          <Link to="/" aria-label="Submitiv home" className="shrink-0 flex items-center min-h-[44px]">
            <span className="font-display text-[28px] leading-none">Submitiv<span className="text-red-200">.</span></span>
          </Link>
          <nav className="hidden md:flex items-center gap-9 mx-auto" aria-label="Main">
            {NAV_LINKS.map((link) => (
              <a key={link.href} href={link.href} className="min-h-[44px] flex items-center text-sm text-white/90 hover:text-white transition-colors">
                {link.label}
              </a>
            ))}
          </nav>
          <Link to="/login" className="hidden md:flex ml-auto min-h-[44px] items-center text-sm text-white/90 hover:text-white transition-colors">
            Log in
          </Link>
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-expanded={menuOpen}
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            className="md:hidden ml-auto h-11 w-11 flex items-center justify-center rounded-full text-white hover:bg-white/10 transition-colors"
          >
            {menuOpen ? <X size={26} /> : <Menu size={26} />}
          </button>
          {menuOpen && (
            <nav className="md:hidden absolute left-5 right-5 top-[68px] bg-white text-ink-900 rounded-card shadow-xl px-5 py-2" aria-label="Mobile">
              {NAV_LINKS.map((link) => (
                <a key={link.href} href={link.href} onClick={() => setMenuOpen(false)} className="flex items-center min-h-[52px] text-base font-medium border-b border-stone-100">
                  {link.label}
                </a>
              ))}
              <Link to="/login" onClick={() => setMenuOpen(false)} className="flex items-center min-h-[52px] text-base font-medium">
                Log in
              </Link>
            </nav>
          )}
        </header>

        <div className="max-w-4xl mx-auto px-5 sm:px-8 text-center pt-14 sm:pt-20">
          <motion.h1 {...rise(reduced, 0)} className="font-display text-[42px] leading-[1.05] whitespace-nowrap sm:whitespace-normal sm:text-7xl tracking-tight">
            Submitted on time.
            <br />
            <span className="italic">With proof.</span>
          </motion.h1>
          <motion.p {...rise(reduced, 0.1)} className="text-red-50 text-base sm:text-lg leading-relaxed max-w-xl mx-auto mt-6">
            One link for assignments and quizzes.
            <br />
            The server enforces the deadline.
          </motion.p>
          <motion.div {...rise(reduced, 0.18)} className="flex flex-col sm:flex-row items-center justify-center gap-4 sm:gap-7 mt-8">
            <Link to="/register" className="inline-flex items-center justify-center bg-white text-ink-900 text-base font-medium rounded-full px-8 min-h-[54px] hover:bg-stone-100 transition-colors">
              Get started
            </Link>
            <Link to="/track" className="inline-flex items-center min-h-[44px] text-base text-white underline underline-offset-4 decoration-white/70 hover:decoration-white">
              Track submission
            </Link>
          </motion.div>
        </div>

        <motion.div {...rise(reduced, 0.26)} className="max-w-[1120px] mx-auto px-4 sm:px-8 mt-12 sm:mt-14">
          <div className="rounded-t-[18px] sm:rounded-t-[22px] overflow-hidden shadow-none bg-white">
            <img
              src="/dashboard-hero.svg"
              alt="Submitiv dashboard overview with submission analytics"
              width={2800}
              height={1255}
              className="block w-full h-auto"
              fetchPriority="high"
            />
          </div>
        </motion.div>
      </section>

      <main>
        <div className="max-w-6xl mx-auto px-5 sm:px-8">
          {/* How it works: three plain steps */}
          <section aria-label="How Submitiv works" className="py-16 sm:py-24">
            <p className="text-center text-sm font-medium tracking-[0.22em] text-primary-600">HOW IT WORKS</p>
            <h2 className="font-display text-4xl sm:text-5xl tracking-tight text-center mt-5 mb-14">One link. Every submission in order.</h2>
            <div className="grid sm:grid-cols-3 gap-10 sm:gap-8">
              {[
                ["Create", "Set what to submit and the deadline. Or upload slides and approve Quizy questions."],
                ["Share", "Send one link or flyer with QR. Submitters need no account."],
                ["Review", "Feedback, marks, tracking and class results in one place."],
              ].map(([step, text], i) => (
                <div key={step}>
                  <p className="font-mono text-sm text-primary-600">0{i + 1}</p>
                  <h2 className="font-display text-2xl mt-2">{step}</h2>
                  <p className="text-sm text-ink-600 leading-relaxed mt-2 max-w-xs">{text}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Product */}
          <section id="product" className="border-t border-stone-200 py-14 sm:py-20 scroll-mt-24">
            <p className="text-sm font-medium text-primary-700">Product</p>
            <h2 className="font-display text-3xl sm:text-4xl tracking-tight mt-3 max-w-xl">
              Deadline-controlled submissions, with proof.
            </h2>
            <p className="text-ink-600 mt-3 max-w-lg leading-relaxed">
              From one shared link to a reviewed, graded result, every step is
              recorded. No lost email, no deadline arguments.
            </p>
            <div className="mt-10 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-10">
              {PRODUCT_FEATURES.map((feature) => (
                <div key={feature.name} className="py-6 border-t border-stone-200">
                  <feature.icon size={20} className="text-primary-600" aria-hidden />
                  <h3 className="font-medium mt-3">{feature.name}</h3>
                  <p className="text-sm text-ink-600 leading-relaxed mt-1">{feature.text}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Use cases */}
          <section id="use-cases" className="border-t border-stone-200 py-14 sm:py-20 scroll-mt-24">
            <p className="text-sm font-medium text-primary-700">Use cases</p>
            <h2 className="font-display text-3xl sm:text-4xl tracking-tight mt-3">Not only assignments.</h2>
            <p className="text-ink-600 mt-3 max-w-lg leading-relaxed">
              Anywhere people must send work before a deadline, and someone must
              review it with proof, Submitiv fits.
            </p>
            <div className="mt-10 grid sm:grid-cols-2 gap-x-12">
              {USE_CASES.map((useCase) => (
                <div key={useCase.name} className="py-5 border-t border-stone-200">
                  <h3 className="font-medium">{useCase.name}</h3>
                  <p className="text-sm text-ink-600 leading-relaxed mt-1">{useCase.text}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Quizy */}
          <section id="quizy" className="border-t border-stone-200 py-14 sm:py-20 scroll-mt-24">
            <p className="text-sm font-medium text-primary-700">Quizy</p>
            <h2 className="font-display text-3xl sm:text-4xl tracking-tight mt-3 max-w-xl">
              Slides in. Class quiz out.
            </h2>
            <p className="text-ink-600 mt-3 max-w-lg leading-relaxed">
              Upload up to 5 slide files or paste text. AI drafts the questions,
              you approve every one. Students enter their registration number,
              questions shuffle for everyone, the server keeps time, and the
              score shows instantly.
            </p>
            <div className="mt-10 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-10">
              {QUIZY_FEATURES.map((feature) => (
                <div key={feature.name} className="py-6 border-t border-stone-200">
                  <feature.icon size={20} className="text-primary-600" aria-hidden />
                  <h3 className="font-medium mt-3">{feature.name}</h3>
                  <p className="text-sm text-ink-600 leading-relaxed mt-1">{feature.text}</p>
                </div>
              ))}
            </div>
            <p className="text-sm text-ink-400 mt-2 flex items-center gap-2">
              <BadgeCheck size={16} className="text-primary-600 shrink-0" aria-hidden />
              Harder to cheat, every attempt logged. No false promises.
            </p>
            <Link to="/register" className="inline-block mt-7">
              <Button size="lg" className="rounded-full px-7">
                Create a Quizy <ArrowRight size={16} />
              </Button>
            </Link>
          </section>

          {/* FAQ — Apple Support style */}
          <section id="faq" className="border-t border-stone-200 py-16 sm:py-24 scroll-mt-24">
            <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-10 lg:gap-20 items-start">
              {/* Mobile: current live style. PC: updated two-column style. */}
              <div className="lg:hidden">
                <h2 className="font-display text-4xl tracking-tight">Frequently asked questions</h2>
                <p className="text-ink-600 mt-4 leading-relaxed">
                  Plain answers about submissions, deadlines, tracking, grading,
                  Quizy and team roles.
                </p>
              </div>
              <div className="hidden lg:block lg:sticky lg:top-24">
                <p className="text-sm font-medium text-primary-700">FAQ</p>
                <h2 className="font-display text-5xl tracking-tight mt-3">Questions,<br />answered plainly.</h2>
                <p className="text-ink-600 mt-4 leading-relaxed max-w-sm">
                  Submissions, deadlines, tracking, grading, Quizy and team roles.
                </p>
              </div>
              <div className="border-b border-stone-200 lg:-mt-1">
                {FAQS.map((faq) => (
                  <details key={faq.q} id={faq.id} className="border-t border-stone-200 group scroll-mt-28">
                    <summary className="flex items-center justify-between gap-6 min-h-[64px] py-4 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                      <span className="text-base sm:text-lg font-medium text-ink-900">{faq.q}</span>
                      <span className="relative h-5 w-5 shrink-0 text-ink-400" aria-hidden>
                        <span className="absolute left-0 top-1/2 h-px w-5 -translate-y-1/2 bg-current" />
                        <span className="absolute left-1/2 top-0 h-5 w-px -translate-x-1/2 bg-current transition-transform duration-200 group-open:rotate-90 group-open:opacity-0" />
                      </span>
                    </summary>
                    <p className="text-[15px] text-ink-600 leading-relaxed pb-7 pr-8 max-w-2xl">{faq.a}</p>
                  </details>
                ))}
              </div>
            </div>
          </section>

          {/* Ink close */}
          <section className="mb-16 sm:mb-24 rounded-panel bg-panel-900 text-white px-6 py-14 sm:p-16 text-center">
            <h2 className="font-display text-3xl sm:text-4xl tracking-tight">Free to start.</h2>
            <p className="text-stone-400 mt-3 max-w-md mx-auto leading-relaxed">
              Create your first submission link or Quizy in minutes. Paid plans come
              later, only when Submitiv earns them.
            </p>
            <Link to="/register" className="inline-block mt-8">
              <Button size="lg" className="rounded-full px-7">
                Get started free <ArrowRight size={16} />
              </Button>
            </Link>
          </section>
        </div>
      </main>

      {/* Apple-style footer: small text, columns, hairlines */}
      <footer className="bg-stone-50 text-ink-500">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 pt-8 pb-6 text-xs leading-relaxed">
          <div className="space-y-2 pb-5 border-b border-stone-200">
            <p>Submitters do not need an account. Every successful submission receives a reference code and receipt.</p>
            <p>Quizy questions are drafted by AI and approved by the lecturer before publishing. Scores show immediately; answers print after the quiz closes.</p>
            <p>Free to start. No credit card required.</p>
          </div>

          <nav className="grid grid-cols-2 md:grid-cols-4 gap-8 py-7 border-b border-stone-200" aria-label="Footer">
            <div>
              <h3 className="font-medium text-ink-900 mb-2.5">Product</h3>
              <ul className="space-y-2">
                <li><a href="#product" className="hover:underline">Submissions</a></li>
                <li><a href="#product" className="hover:underline">Deadline and receipt</a></li>
                <li><Link to="/track" className="hover:underline">Track submission</Link></li>
                <li><a href="#product" className="hover:underline">Review and grading</a></li>
              </ul>
            </div>
            <div>
              <h3 className="font-medium text-ink-900 mb-2.5">Use cases</h3>
              <ul className="space-y-2">
                <li><a href="#use-cases" className="hover:underline">Assignments</a></li>
                <li><a href="#use-cases" className="hover:underline">Project review</a></li>
                <li><a href="#use-cases" className="hover:underline">Organisation work</a></li>
                <li><a href="#use-cases" className="hover:underline">Recruitment</a></li>
                <li><a href="#use-cases" className="hover:underline">NGOs and events</a></li>
              </ul>
            </div>
            <div>
              <h3 className="font-medium text-ink-900 mb-2.5">Quizy</h3>
              <ul className="space-y-2">
                <li><a href="#quizy" className="hover:underline">How Quizy works</a></li>
                <li><a href="#quizy" className="hover:underline">Shuffled questions</a></li>
                <li><a href="#quizy" className="hover:underline">Server timer</a></li>
                <li><Link to="/register" className="hover:underline">Create a Quizy</Link></li>
              </ul>
            </div>
            <div>
              <h3 className="font-medium text-ink-900 mb-2.5">Company</h3>
              <ul className="space-y-2">
                <li><a href="#faq" className="hover:underline">FAQ</a></li>
                <li><Link to="/login" className="hover:underline">Login</Link></li>
                <li><Link to="/register" className="hover:underline">Get started</Link></li>
                <li><a href="#faq-privacy" className="hover:underline">Privacy</a></li>
                <li><a href="#faq-terms" className="hover:underline">Terms</a></li>
              </ul>
            </div>
          </nav>

          <div className="pt-5 flex flex-col gap-3">
            <p className="flex items-center gap-2">
              <Wordmark className="text-sm" />
              <span>Create. Share. Collect. Close.</span>
            </p>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-0 pt-3 border-t border-stone-200">
              <p>Copyright © {new Date().getFullYear()} Submitiv. All rights reserved.</p>
              <p className="sm:ml-6 flex items-center gap-2">
                <a href="#faq-privacy" className="hover:underline">Privacy Policy</a>
                <span aria-hidden className="text-stone-300">|</span>
                <a href="#faq-terms" className="hover:underline">Terms of Use</a>
                <span aria-hidden className="text-stone-300">|</span>
                <a href="#faq" className="hover:underline">FAQ</a>
              </p>
              <p className="sm:ml-auto">English (Nigeria)</p>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
