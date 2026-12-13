# Bharat Airlines Command Center (Project 1)

Standalone Airline Backend Simulator, Python Machine Learning Microservice, and Managing Director Command Center Dashboard.

## Architecture
- `backend/`: Node.js 24 + TypeScript + Express 5 + Mongoose 9 + MongoDB (with Vercel Serverless `api/index.ts`, Catch-Up 24/7 Simulation Clock & `/api/v1/sim/cron-tick`)
- `ml-service/`: Python 3.12 (`uv`) + FastAPI + PyTorch + XGBoost + scikit-learn (`Dockerfile` + `render.yaml` for free cloud deployment, plus trained weights exported to `backend/src/config/mlWeights.json` for zero-cold-start Vercel Node inference)
- `dashboard/`: React 19 + Vite 8 + Tailwind CSS v4 + Recharts + Leaflet + Web Speech API
- `shared/`: Canonical `#47143D` / `#C9A24B` / `#F8F3E8` theme, SVG logo (`भारत AIRLINES`), and REST API contract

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
