# Bharat Airlines Command Center (Project 1)

Airline management research prototype with a scenario engine, Python machine-learning microservice, and Managing Director dashboard.

## Architecture
- `backend/`: Node.js 24 + TypeScript + Express 5 + Mongoose 9 + MongoDB (with Vercel Serverless `api/index.ts`, Catch-Up 24/7 Simulation Clock & `/api/v1/sim/cron-tick`)
- `ml-service/`: Python 3.12 (`uv`) + FastAPI + scikit-learn + XGBoost (`xgboost-cpu` on Linux/Windows so the Vercel Python bundle stays under 500 MB, plus trained weights exported to `backend/src/config/mlWeights.json` for zero-cold-start fallback)
- `dashboard/`: React 19 + Vite 8 + Tailwind CSS v4 + Recharts + Leaflet + Web Speech API
- `shared/`: Canonical `#47143D` / `#C9A24B` / `#F8F3E8` theme, SVG logo (`भारत AIRLINES`), and REST API contract

## Simulation and AI boundaries
- This repository is not connected to a real airline, aircraft manufacturer or lessor, bank, payment processor, payroll provider, hotel system, airport/slot authority, air-traffic service, ADS-B feed, or DGCA system. Nothing here places orders, moves external funds, sells a real ticket, dispatches an aircraft, or creates a regulatory record.
- Fleet catalog prices, lease rates, cabin allowances, taxes, delivery, insurance, financing, aircraft valuations, and forecast ranges are internal scenario assumptions. They have no attached current supplier quote or verified market source; an estimate generated from them is not an invoice, offer, or procurement recommendation.
- The fleet acquire, retire, and maintenance actions change only application data and its scenario ledger. An aircraft record is not an aircraft delivery; maintenance events do not represent actual work, an engineer's sign-off, or a return-to-service certification.
- Route timings are modelled from coordinates, cruise-speed assumptions, and fixed time pads. They are not published schedules, airport slot confirmations, weather-aware dispatch calculations, or live aircraft tracking.
- Finance, bank-loan decisions, payroll, passengers, bookings, fares, hotels, partner sales, and company staff are application records or generated scenarios, not real balances, credit decisions, employees, bookings, contracts, or payments.
- ML benchmarks and generated customer profiles use synthetic inputs; their output is advisory and is not live market or airline data.
- Simulated customer bookings use the customer-choice model and are explicitly marked `SIMULATED_ML`. A booking is recorded only when the simulated customer chooses a bookable flight.
- In SCRATCH mode, autopilot is enabled by default and can be paused from the command-center header. It may raise capped synthetic equity (up to ₹500 Cr), lease one starter aircraft, recruit explicitly synthetic route-qualified crew, and schedule an ML-ranked weekly route plan. The dashboard and immutable ledger identify these as simulated actions; no real funding, employees, or regulatory records are created.
- Autopilot startup actions respect a cash reserve and the configured equity cap. Operational route activation and each flight still require aircraft, hub, range, slot, curfew, licence, medical, duty/rest, and full-flight-crew checks. A failed gate blocks dispatch and raises an MD-visible exception; the MD can pause automation or handle the exception.
- Agent cycles review telemetry and prepare recommendations. They do not autonomously change fares, create partner revenue, or certify an aircraft as airworthy; qualified engineering sign-off remains mandatory.
- Aircraft acquired through either supported path receive persisted, ML-ranked deployment plans with demand, slot, quota, utilization, and model-source details, plus route-specific qualified crew coverage and hiring gaps. With autopilot enabled, the simulator may staff and execute a plan after its operational checks pass; with autopilot paused, the plan remains available for MD review.
- If the Python ML service is unavailable, the backend uses its exported customer-choice model and a deterministic route-scoring heuristic, with the source identified in responses.

### Capability-by-capability reality check
- **Fleet and procurement:** model specifications are planning references; prices, leases, vendor comparisons, and acquisition totals are unverified assumptions. There is no OEM/lessor quote or order integration.
- **Routes and flight operations:** route feasibility and countdowns are calculated within the application. There are no confirmed airport slots, weather/NOTAM feeds, operational-control system, or live aircraft tracking feed.
- **Crew, maintenance, and safety:** staffing and qualifications are application records. Maintenance actions update scenario state only; they cannot verify licences, perform work, or certify an aircraft.
- **Finance and payroll:** the ledger, loan scoring, payroll, and funding actions are internal records. They do not connect to a bank, investor, payment rail, or payroll provider.
- **Bookings and commercial partners:** fares and bookings are application-generated or scenario data. No live airline inventory, GDS/NDC channel, payment settlement, hotel contract, or partner booking integration is configured.
- **AI and ML:** model outputs use synthetic data, internal assumptions, or a deterministic fallback; they are not evidence of live demand or authority to run an airline.

Turning any of these into a real service requires selecting and contracting providers, configuring credentials and licensed data, completing regulatory/security reviews, and having qualified people validate and operate the workflows. Until then, scenario labels must remain visible.

## Run Locally (Windows)
Run `./start-command-center.ps1` (or launch each in its own terminal):
1. Python ML Service (`:8000`): `cd ml-service; .venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000`
2. Backend API (`:4000`): `cd backend; npm run dev`
3. MD Dashboard (`:5173`): `cd dashboard; npm run dev`

Local development/test MD login only: `md@bharatairlines.in` / `Bharat@2026`. Production does not use this password.

## Deploy the hosted research workspace
1. **Database**: Provision a MongoDB cluster with network access restrictions, backups, and capacity appropriate for your deployment. Atlas M0 is suitable only for a non-sensitive demonstration, not production personal or financial data.
2. **Backend Project on Vercel**: Import `backend/` as a Vercel Project with env vars:
   - `MONGODB_URI`, random `JWT_SECRET` and `CRON_SECRET` values of at least 32 characters each, `MD_INITIAL_PASSWORD` (unique, at least 16 characters), exact `CORS_ORIGINS` (the deployed Dashboard & Customer Web origins), and optional `ML_SERVICE_URL`.
   - Set these in Vercel's **Production** environment. An incomplete backend configuration now returns a JSON `503` naming the missing setting instead of failing before Express can respond. On first initialization it creates only the MD account; demo customer/corporate logins are development/test-only. If the existing MD account still has the known development password, startup rotates it to `MD_INITIAL_PASSWORD`.
3. **Scenario scheduler**: Configure the supported heartbeat in `.github/workflows/sim-heartbeat.yml` with `BHARAT_BACKEND_URL` and `CRON_SECRET`. Treat scheduled execution as best-effort; monitor it and use a production scheduler with delivery guarantees if the research workflow depends on reliable ticks.
4. **MD Dashboard Project on Vercel**: Import `dashboard/` as a separate Vercel Project with the build-time variable `VITE_API_URL=https://your-backend.vercel.app/api/v1`, then redeploy. The client normalizes a backend URL that omits `/api/v1`; if the variable is missing, a separate dashboard deployment will otherwise call its own static site instead of the API.
5. **Customer Website Project on Vercel**: Import `bharat-airlines-customer-web/` as its own separate Vercel Project with `VITE_API_URL=https://your-backend.vercel.app/api/v1`.

After deployment, verify `https://your-backend.vercel.app/` returns the backend JSON status before testing MD login. A non-JSON response on the dashboard login screen now reports the API base URL configuration issue instead of the generic `POST /auth/md/login failed` message. Do not copy the development password into Vercel.
