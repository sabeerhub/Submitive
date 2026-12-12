<div align="center">

<img src="assets/submitiv-animated.svg" alt="Submitiv — Create. Share. Submit. On time, proven." width="640" />

A deadline-controlled submission platform. An organization creates a submission
request, shares one link, and people submit **without creating an account**.
Every submission receives a unique reference and receipt, and the **server** —
not the phone clock — enforces the deadline.

![Status](https://img.shields.io/badge/status-in%20active%20development-DC2626)
![Tests](https://img.shields.io/badge/tests-122%20passing-16A34A)
![Stack](https://img.shields.io/badge/React%20%2B%20Express%20%2B%20Postgres-1A0508)

</div>

---

## The problem

Lecturers collect assignments over WhatsApp and email. Files get lost,
students argue about whether they submitted on time, and nobody has proof.
The same pain hits NGOs collecting applications, recruiters collecting
documents, and event organizers collecting entries.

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

Submitiv is not a form builder and not an LMS. It does one workflow
exceptionally well: collecting, verifying, managing, and reviewing
submissions under a deadline.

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
  retries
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
- **Templates and team management** — reuse request setups, invite members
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
| Core submission flow, references, receipts | Built |
| Submission management, preview, download | Built |
| Security audit + Phase 3E-0 fixes | Done, tested |
| Lecturer review workflow (Phase 3E-1) | Built on `phase-3e1-review` branch |
| Automated tests | 106 passing (82 backend, 24 frontend) |
| Live staging verification | Next gate — not yet run |
| Public deployment + custom domain | Planned after staging proof |
| Secure submitter tracking + grading | Built on `phase-3e1-review` branch |
| Corrections / resubmission | Roadmap |
| Submitiv Quiz (AI-drafted, lecturer-approved) | Roadmap, after pilot |

## Roadmap

1. **Prove it live** — staging verification: real submission, deadline
   rejection, cross-organization block, private download, email delivery
2. **Pilot** — one lecturer, one real assignment, measured results
3. **Corrections** — students fix submissions under clear rules after a
   needs-correction decision
4. **Exports, admin, hardening** — safe exports, platform admin, monitoring,
   backups with tested restore
5. **Submitiv Quiz** — lecturer uploads lecture slides, AI drafts questions,
   lecturer approves every one, students answer by reg number under a server
   timer, lecturer receives the class list with scores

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
