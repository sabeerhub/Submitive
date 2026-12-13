<div align="center">

<img src="assets/submitiv-animated.svg" alt="Submitiv — Create. Share. Submit. On time, proven." width="640" />

A deadline-controlled submission, review and class-quiz platform. A lecturer,
organisation, recruiter or event team creates a submission request, shares one
link, and people submit **without creating an account**. Every submission
receives a unique reference and receipt, reviewers give feedback and marks,
and the **server** — not the phone clock — enforces the deadline. With
**Quizy**, lecturers also turn their slides into a shuffled, server-timed
class quiz.

![Status](https://img.shields.io/badge/status-in%20active%20development-DC2626)
![Tests](https://img.shields.io/badge/tests-238%20passing-16A34A)
![Stack](https://img.shields.io/badge/React%20%2B%20Express%20%2B%20Postgres-1A0508)

**Live:** [submitive.vercel.app](https://submitive.vercel.app) · **API health:** [submitiv-backend.onrender.com/health](https://submitiv-backend.onrender.com/health)

Deployed and reachable. Full real-user proof on a lecturer's phone is still
the next gate — see honest status below.

</div>

---

## The problem

Lecturers collect assignments over WhatsApp and email. Files get lost,
students argue about whether they submitted on time, and nobody has proof.
The same pain hits project supervisors reviewing final-year work, organisations
collecting reports and documents, recruiters collecting CVs, NGOs collecting
applications, and event organizers collecting entries. Submitiv is built for
all of them — not only assignment submission.

## How Submitiv solves it

1. **Create** — a lecturer or organization creates a submission request:
   title, instructions, what to submit, deadline with timezone.
2. **Share** — one public link. No app install, no account for submitters.
3. **Submit** — students enter their details and submit a file, image, text,
   or link from any phone.
4. **Verify** — each successful submission gets a unique reference
   (e.g. `SUB-7K4P-9X2M`) and a receipt. Proof, settled.
5. **Review** — owner/admin reviewers mark submissions Reviewed (with an
   optional mark), Needs Correction, or Rejected, always with feedback
   where it matters.
6. **Track** — after the deadline, the student enters their reference ID
   plus the email or registration number they submitted with (the lecturer
   chooses which) and sees the decision, the lecturer's comment and their
   mark. No account, nobody else's data.
7. **Expire** — when the deadline passes, the server stops accepting
   submissions. Changing a phone clock changes nothing.

Submitiv is not a generic form builder and not an LMS. It does one workflow
exceptionally well: collecting, verifying, managing, and reviewing work under
a deadline — assignments, project reviews, organisation documents, recruitment
applications, NGO and event entries — plus Quizy for class quizzes.

## Creating a submission — categories, ready fields

Creating is a calm step flow: **Category → Basics → Fields → Rules → Preview**.
The category is one clean dropdown, not scattered cards. Choose a category and
Submitiv fills ready fields; edit, add, remove, reorder, or mark any field
required. Preview shows exactly what the submitter sees before publishing,
with a publish checklist and autosaved draft.

| Category | Ready fields filled for you |
|---|---|
| Assignment | Full name, registration number, email, assignment file |
| Project review | Full name, email, project title, project link, project file, description |
| Job application | Full name, email, phone, position, CV file, cover letter |
| Grant or funding | Organisation, contact name, email, phone, proposal file, amount |
| Event registration | Full name, email, phone, ticket type, payment proof (optional) |
| Customer request | Full name, email, phone, request type, message, attachment (optional) |
| General submission | Full name, email, title, message, file (optional) |

Rules have sensible starting defaults per category and the creator can change
them — with one locked exception. **Assignment: deadline required, one
submission per registration number, and after the deadline the link is simply
not available — timeout.** No late mark, no late acceptance, server-enforced
even against direct API calls. Other categories may have an optional deadline,
allow late submission, or allow many submissions, as their work requires.

## Who it is for

- **Lecturers and departments** — assignments, project review, Quizy quizzes
- **Organisations and teams** — reports, documents and approvals with proof
- **Recruiters** — CVs, portfolios and application documents, no account needed
- **NGOs and event organisers** — applications and entries under a fair deadline

```mermaid
flowchart LR
    A[Create request] --> B[Share one link]
    B --> C[Submit — no account]
    C --> D[Reference + receipt]
    D --> E[Lecturer reviews]
    E --> F[Deadline expires<br/>server-enforced]
    style A fill:#1A0508,color:#FFFFFF,stroke:#1A0508
    style C fill:#DC2626,color:#FFFFFF,stroke:#DC2626
    style F fill:#1A0508,color:#FFFFFF,stroke:#1A0508
```

## Features

- **No-account public submission** — mobile-first, built for inexpensive
  Android phones and unreliable networks
- **Server-enforced deadlines** — checked on every submission operation,
  including direct API calls
- **Unique references and receipts** — server-generated, printable, emailable
- **Lecturer review workflow** — Pending / Reviewed / Needs Correction /
  Rejected, feedback required for corrections and rejections, optional
  mark (score / max), full audit history, email notifications with safe
  retries — quiet white design, serif title, one red button, no clutter.
  Forgot-password email uses the same design: the backend generates the
  reset link with the Firebase Admin SDK and sends it via Resend, with a
  generic anti-enumeration response and per-IP/per-email rate limits
- **Student tracking** — reference ID (`SUB-XXXX-XXXX`, unambiguous
  alphabet, collision-safe by database constraint + retry) plus email or
  registration number; anti-enumeration errors, rate-limited, mark shown
  only after review
- **Multi-organization workspaces** — one lecturer can belong to several
  organizations; data is isolated per workspace and enforced server-side
- **Submission management** — server-side search, filters, pagination,
  PDF/image preview, authorized original-file download
- **Private files** — private storage, short-lived signed URLs, no internal
  storage paths exposed
- **Quizy** — a step flow in the lecturer's own words: add text or upload
  up to 5 slide files (PDF/PPTX), answer *"How many questions do you
  want?"*, then minutes, course title and course code (optional), create
  the draft, review, publish. AI drafts MCQ + True/False questions
  (difficulty mix, equal marks) with a second AI provider as automatic
  backup, and the lecturer approves every question, answer and explanation
  before anything goes live; manual and paste-your-questions paths always
  work, even with no AI key; students answer by registration
  number only, one attempt, server timer, autosave, instant score, printable
  revision sheet after the quiz closes. **Every student's paper is shuffled**
  — question order and options (MCQ and True/False) are randomised per
  attempt on the server, the answer key never leaves the server, and grading
  maps each student's displayed positions back to the key
- **File viewer in review** — read the submission where you grade it, no
  download-and-come-back: PDF inline with page navigation and zoom, images,
  text/CSV, and honest labelled text preview for Word/PowerPoint (formatting
  not shown, original one tap away). Grading, comments and correction sit
  beside the viewer on desktop; mobile opens a bottom sheet. Files stay
  private behind short-lived signed URLs, refreshed automatically
- **Share flyer** — publish gives one link plus a printable flyer with course
  code, course title, question/instructions and a QR code to the submission
  page; share by WhatsApp, Web Share, download PNG, or copy link
- **Team roles and invites** — Owner (full power), Admin (review, publish,
  invite), Member (view and review only; cannot delete the workspace or
  remove people). Email-link invites with hashed tokens and 7-day expiry,
  in-app invite card, accept/decline page, role badge in the workspace
  switcher. Roles are enforced on the server, not just hidden in the UI
- **Settings** — real Profile, Workspace, Notifications, Security and Danger
  zone pages. Every control works or honestly explains why it cannot.
  Notification toggles are Glisse Liquid Glass switches in white and
  Submitiv Red, exact Apple geometry, and preferences are enforced at real
  send time
- **Monitor dashboard** — same login page for everyone; the server role
  decides the landing dashboard, with backend RBAC (Owner full control,
  Admin resolves errors, Support view/search/export/notes; owner access
  configured server-side only). Premium side navigation on desktop and a
  side drawer on mobile (no bottom nav); every item is its own page:
  Overview (KPIs, analytics chart and live activity), Users, Workspaces,
  Submissions, Quizy, Alerts, Audit, Backup, Health, Errors, Security, Usage,
  System, Notes, Access and Settings. Workspaces/Submissions/Quizy show real
  system-wide lists with audited owner/admin actions; Alerts uses real error
  and login counts with owner thresholds and test email; Audit is searchable
  and exportable; Backup shows live record counts and owner-recorded checks
  only, never invented provider status. Users shows real total/new counts and a
  searchable recent-users list with workspace counts — never passwords.
  Settings is owner-only control: maintenance mode (immediate or scheduled
  window, custom message, premium public maintenance page, owner login
  bypass), Quizy/AI/submissions feature toggles and an announcement banner,
  all backend-enforced with an audit log; admin/support read only. Health cards (frontend, backend, database),
  today and all-time real counts, and a 7/30-day analytics chart of real
  submissions, quizzes created and errors by Nigeria calendar day. Last
  server/AI errors with resolve, failed logins and rate-limit blocks, AI
  generation and storage usage, deploy version, uptime, error rate and
  response times. Server errors, auth failures, rate limits and AI usage
  are captured to `error_events`; anything unavailable says so instead of
  showing a fake zero
- **Premium workspace switcher** — switch organisations in one tap, current
  workspace and role always clear
- **Exports** — CSV/ZIP with spreadsheet formula-injection protection

## Security model

Security is a release requirement, not polish:

- Authorization and validation enforced on the server for every protected
  operation; frontend state is never proof of access
- Cross-organization access blocked and tested
- Stored-XSS sanitization on rendered submission content
- File registration verifies ownership, deadline, real stored size, and
  exact storage path server-side; encoded-path tricks rejected
- Rate limits on public and sensitive endpoints
- Review decisions, audit history, and notification outbox written atomically
- Secrets never in source control, frontend bundles, URLs, or logs

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React, Vite, TypeScript, Tailwind CSS |
| Backend | Express, TypeScript |
| Database | Supabase / PostgreSQL |
| File storage | Supabase Storage (private, signed URLs) |
| Authentication | Firebase Authentication (identity only) |
| Email | Resend |

```mermaid
flowchart TB
    S[Student phone<br/>no account] -->|public link| FE[React frontend]
    L[Lecturer] -->|login| FE
    FE --> API[Express API<br/>deadline + authorization]
    API --> DB[(Supabase Postgres<br/>submissions · reviews · audit)]
    API --> ST[Supabase Storage<br/>private files]
    API --> EM[Resend<br/>receipts + notifications]
    style API fill:#DC2626,color:#FFFFFF,stroke:#DC2626
    style DB fill:#1A0508,color:#FFFFFF,stroke:#1A0508
```

## Brand

Three colors only. No gradients, no decoration for its own sake.

| Color | Hex | Role |
|---|---|---|
| Submitiv Red | `#DC2626` | Deadline, primary actions, the dot |
| Ink | `#1A0508` | Wordmark, text, icon background |
| White | `#FFFFFF` | Background, the check |

The wordmark is the brand: **Submitiv.** — bold, tight, full stop in red.
The clock-ring check is the app icon. The favicon is the full-name wordmark alone.

## Project status — honest, by gate

Built is not the same as live-verified, and this README will never pretend
otherwise.

| Area | Status |
|---|---|
| Core submission flow, references, receipts | Built, deployed |
| Category dropdown, ready fields, assignment timeout | Built, merged, migration applied live |
| File viewer with grading beside it | Built, merged; real-file phone proof owed |
| Lecturer review, tracking, grading | Built, deployed |
| Share flyer with QR | Built, deployed |
| Team roles and invites | Built, merged; live invite proof owed |
| Settings with Glisse toggles | Built, merged; phone proof owed |
| Quizy step flow, shuffle, server timer | Built, merged, database repaired live; real class-quiz proof owed |
| Monitor dashboard with RBAC | Built, merged; migration apply + owner phone proof owed |
| Automated tests | 238 passing (174 backend, 64 frontend), verified 2026-12-13 |
| Live deployment | Frontend and API reachable (links above) |
| Real lecturer pilot | Next gate — one lecturer, one assignment, measured |
| Custom domain | Planned; Nigerian mobile-data proof without VPN required |
| Corrections / resubmission | Roadmap |

## Roadmap — global standard, in order

1. **Prove it with real people** — one lecturer pilot, one real assignment
   and one real Quizy class quiz, measured: completion, failures, disputes,
   time saved
2. **Trust basics** — privacy consent, accessibility (screen reader,
   keyboard, large text, cheap Android), audit history, CSV/PDF export,
   backup with tested restore
3. **Corrections** — students fix work under clear rules after a
   needs-correction decision, with old and new files compared in the viewer
4. **Page comments and rubric grading** — comment on the exact page,
   marks per part with automatic total, fast next/previous marking
5. **Custom domain** — public home that opens on Nigerian mobile data
   without VPN, then organisation branding
6. **Languages** — English first, Hausa and French after pilot proof
7. **Scale honestly** — monitoring, rate-limit and file-safety hardening,
   analytics that match the real submission list

No charging before repeat use. No fake metrics, ever.

## Run locally

```bash
# Database: apply the schema to your Supabase/Postgres project
psql <your-connection-string> -f database/schema.sql

# Backend
cd backend && cp .env.example .env   # fill in Firebase + Supabase values
npm install && npm run dev           # http://localhost:4000

# Frontend
cd frontend && cp .env.example .env
npm install && npm run dev           # http://localhost:5173

# Tests
cd backend && npm test
cd frontend && npm test
```

## Author

**Mustapha Abdulsalam "Sabeer"** — frontend developer and AI builder, Nigeria.

- GitHub: [@sabeerhub](https://github.com/sabeerhub)
- LinkedIn: [masabeer](https://www.linkedin.com/in/masabeer)
- Instagram: [@svbeer_](https://instagram.com/svbeer_)
- TikTok: [@svbeer_](https://tiktok.com/@svbeer_)
- X: [@_svbeer](https://x.com/_svbeer)

---

<div align="center">

**Submitiv — every submission, on time, with proof.**

</div>
