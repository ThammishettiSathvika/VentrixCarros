# VentrixCarros

VentrixCarros is a company recruitment platform. The frontend is plain HTML, CSS, and JavaScript. The API uses Node.js, Express, Sequelize, and MySQL. Optional integrations include Resend for verification email, Razorpay for subscriptions, and OpenAI for recruiting assistance.

## Requirements

- Node.js 20 or later and npm
- MySQL 8 or compatible MySQL server
- Visual Studio Code and Live Server (for local frontend use)

## Local setup

1. Create the database in MySQL Workbench:

   ```sql
   CREATE DATABASE ventrixcarros;
   ```

2. Open a terminal in `ventrixcarros-backend` and install dependencies:

   ```powershell
   npm install
   ```

3. Copy `ventrixcarros-backend/.env.example` to `ventrixcarros-backend/.env`, then fill in database credentials and the secrets for integrations you use. Keep `.env` private; it must never be committed or shared.

4. Start the API from the backend folder:

   ```powershell
   npm run dev
   ```

   The API defaults to `http://localhost:5000`. Check `http://localhost:5000/api/health` for the health response. Sequelize syncs the models on startup; use a migration-based schema process before production deployment.

5. Open the `company app` folder in VS Code and use Live Server to open `index.html`. The shared frontend API setting is in `company app/config.js`; its local value points to `http://localhost:5000/api`.

For an existing database, apply the existing shortlist/screening migrations in order before deploying code that uses their columns. Set `AI_SCREENING_SELECT_THRESHOLD` and `AI_SCREENING_REJECT_THRESHOLD` in the backend environment for defaults; a job can override these and list mandatory skills or qualifications when it is created. Screening requires valid OpenAI credentials.

## Recruitment workflow automation

Resume intake is API-only in this repository; the student-facing application site is a separate integration. Candidate applications may use `POST /api/applications/:jobId` with multipart form data containing an optional `resume` and `communicationConsent=true` only after the candidate has explicitly agreed to recruitment email notifications. Intake and AI screening do not make final application decisions or send email.

The recruiter can run screening for every eligible application on the selected job from `ai-recruitment.html`; existing assessments are reused, and the Candidates page opens filtered to that job. The Candidates page totals and status tabs are based on the company's application records. AI recommendations do not change application decisions.

Shortlist and hire decisions can create idempotent email events. A rejected status alone never queues a rejection email: the recruiter must open the Candidates-page preview, review/edit the message, and explicitly confirm queueing it. Rejection drafts require OpenAI access. Email delivery is asynchronous and only runs when `RECRUITMENT_AUTOMATION_MODE=live`; the default is `disabled`, and `test` also never contacts providers. Notifications require explicit candidate consent and matching valid candidate-account/profile email addresses. Resend must be configured with `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. The worker retries eligible transient provider failures up to three attempts, and recruiters can queue an eligible failed event for retry through the authenticated retry endpoint. A provider acceptance is not a delivery receipt.

Rejection email queueing checks that the email outbox table exists and returns an explicit service-unavailable error when it does not. No outbox migration is applied automatically.

The new outbox migration, `ventrixcarros-backend/migrations/20261202_create_application_email_events.sql`, is intentionally not run by `sequelize.sync()` and has not been applied automatically. Before enabling the `/api/dashboard/workflow` endpoint or live email automation on an existing database, take and verify a full database backup, then have the database administrator review and apply this migration. It creates a separate event table and does not alter or remove existing application rows. The webhook endpoint `POST /api/webhooks/resend` requires a Resend webhook configured with the private `RESEND_WEBHOOK_SECRET` environment variable; webhook signatures are verified before delivery status is saved.

## Run the automated tests

From `ventrixcarros-backend`, run:

```powershell
npm test
```

The current tests cover authentication and role checks, signup OTP outcomes, company-scoped job and application access, subscription job limits, and rejection of invalid payment and webhook signatures. They use test data and do not call external providers.
## Environment variables

See `ventrixcarros-backend/.env.example` for the variable names. `FRONTEND_URL` must exactly match the frontend origin so the API CORS policy accepts browser requests. For a hosted test deployment, set the frontend API URL to the deployed API address and set `FRONTEND_URL` to the public frontend origin in the backend host's private environment settings. Do not put API keys in frontend files.

## Main areas

- `company app/`: public pages, recruiter dashboard pages, admin pages, and shared frontend configuration.
- `ventrixcarros-backend/src/routes/`: API route definitions.
- `ventrixcarros-backend/src/controllers/`: HTTP request/response handlers.
- `ventrixcarros-backend/src/services/`: application logic and integrations.
- `ventrixcarros-backend/src/models/`: Sequelize data models.
- `ventrixcarros-backend/src/config/`: database, payment, and AI client setup.

## Important deployment notes

- The current frontend configuration is local-only until `company app/config.js` points to the hosted API.
- Use a hosted MySQL database for a public test environment; a database on a personal computer is not publicly reachable by the hosted API.
- Configure secrets only in the backend host's environment-variable settings. Never commit `.env`, API keys, payment secrets, session exports, or real customer data.
- Verify authentication, email delivery, payment webhooks, and authorization on the deployed environment before inviting testers.
- The student-facing website is a separate future integration and is not included in this repository setup.
