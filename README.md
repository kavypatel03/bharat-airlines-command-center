# Bharat Airlines Command Center (Project 1)

Standalone Airline Backend Simulator, Python Machine Learning Microservice, and Managing Director Command Center Dashboard.

## Architecture
- `backend/`: Node.js 24 + TypeScript + Express 5 + Mongoose 9 + MongoDB (with Vercel Serverless `api/index.ts`, Catch-Up 24/7 Simulation Clock & `/api/v1/sim/cron-tick`)
- `ml-service/`: Python 3.12 (`uv`) + FastAPI + scikit-learn + XGBoost (`xgboost-cpu` on Linux/Windows so the Vercel Python bundle stays under 500 MB, plus trained weights exported to `backend/src/config/mlWeights.json` for zero-cold-start fallback)
- `dashboard/`: React 19 + Vite 8 + Tailwind CSS v4 + Recharts + Leaflet + Web Speech API
- `shared/`: Canonical `#47143D` / `#C9A24B` / `#F8F3E8` theme, SVG logo (`भारत AIRLINES`), and REST API contract

## Simulation and AI boundaries
- ML benchmarks and generated customer profiles use synthetic inputs; their output is advisory and is not live market or airline data.
- Simulated customer bookings use the customer-choice model and are explicitly marked `SIMULATED_ML`. A booking is recorded only when the simulated customer chooses a bookable flight.
- In SCRATCH mode, autopilot is enabled by default and can be paused from the command-center header. It may raise capped synthetic equity (up to ₹500 Cr), lease one starter aircraft, recruit explicitly synthetic route-qualified crew, and schedule an ML-ranked weekly route plan. The dashboard and immutable ledger identify these as simulated actions; no real funding, employees, or regulatory records are created.
- Autopilot startup actions respect a cash reserve and the configured equity cap. Operational route activation and each flight still require aircraft, hub, range, slot, curfew, licence, medical, duty/rest, and full-flight-crew checks. A failed gate blocks dispatch and raises an MD-visible exception; the MD can pause automation or handle the exception.
- Agent cycles review telemetry and prepare recommendations. They do not autonomously change fares, create partner revenue, or certify an aircraft as airworthy; qualified engineering sign-off remains mandatory.
- Aircraft acquired through either supported path receive persisted, ML-ranked deployment plans with demand, slot, quota, utilization, and model-source details, plus route-specific qualified crew coverage and hiring gaps. With autopilot enabled, the simulator may staff and execute a plan after its operational checks pass; with autopilot paused, the plan remains available for MD review.
- If the Python ML service is unavailable, the backend uses its exported customer-choice model and a deterministic route-scoring heuristic, with the source identified in responses.

## Run Locally (Windows)
Run `./start-command-center.ps1` (or launch each in its own terminal):
1. Python ML Service (`:8000`): `cd ml-service; .venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000`
2. Backend API (`:4000`): `cd backend; npm run dev`
3. MD Dashboard (`:5173`): `cd dashboard; npm run dev`

Default MD Login: `md@bharatairlines.in` / `Bharat@2026`

## Deploy on Vercel for 24/7 Cloud Simulation
1. **Database**: Create a free **MongoDB Atlas M0** cluster (`$0`), copy the connection string (`MONGODB_URI`).
2. **Backend Project on Vercel**: Import `backend/` as a Vercel Project with env vars:
   - `MONGODB_URI`, `JWT_SECRET`, `CRON_SECRET`, `CORS_ORIGINS` (your deployed Dashboard & Customer Web URLs), and optional `ML_SERVICE_URL` (if deploying `ml-service` on Render Free Tier / Hugging Face Spaces).
3. **24/7 Simulation Heartbeat**: Add `BHARAT_BACKEND_URL` & `CRON_SECRET` to GitHub Repository Secrets so `.github/workflows/sim-heartbeat.yml` calls `/api/v1/sim/cron-tick` every 5 minutes (keeping flights, wear, AI agents & ML demand running 24/7 even on Vercel Free Hobby tier!).
4. **MD Dashboard Project on Vercel**: Import `dashboard/` as a separate Vercel Project with `VITE_API_URL=https://your-backend.vercel.app/api/v1`.
5. **Customer Website Project on Vercel**: Import `bharat-airlines-customer-web/` as its own separate Vercel Project with `VITE_API_URL=https://your-backend.vercel.app/api/v1`.
