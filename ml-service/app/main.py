from fastapi import FastAPI
from pydantic import BaseModel
from app.ml_engines import BharatAviationMLEngine

app = FastAPI(title="Bharat Airlines ML Service", version="1.0.0")
engine = BharatAviationMLEngine()


class ChoiceRequest(BaseModel):
    segment: str = "FAMILY"
    bharat_fare_inr: float = 14800
    comp_fare_inr: float = 16500
    bharat_rating: float = 4.6
    comp_rating: float = 4.7
    time_diff_min: float = 15
    loyalty_score: float = 0.5
    celebration_perk: int = 0


class RouteScoreRequest(BaseModel):
    direct_km: float = 10500
    detour_pct: float = 6.4
    local_demand: float = 340
    conn_demand: float = 280
    free_slots: float = 8
    fare_advantage_pct: float = 16


class HotelLimitRequest(BaseModel):
    current_limit: int = 16
    monthly_occupancies: list[float] = [0.78, 0.88, 0.94, 0.96]


class MonteCarloRequest(BaseModel):
    starting_cash_inr: float = 18450000000
    base_monthly_rev_inr: float = 520000000
    base_monthly_cost_inr: float = 435000000
    n_runs: int = 1000


@app.get("/health")
def health():
    return {"ok": True, "service": "Bharat Airlines Python ML Service", "metrics": engine.model_metrics}


@app.get("/metrics")
def get_metrics():
    return {"models": engine.model_metrics}


@app.post("/predict/customer-choice")
def predict_choice(req: ChoiceRequest):
    return engine.predict_customer_choice(
        req.segment,
        req.bharat_fare_inr,
        req.comp_fare_inr,
        req.bharat_rating,
        req.comp_rating,
        req.time_diff_min,
        req.loyalty_score,
        req.celebration_perk,
    )


@app.post("/predict/route-hub-score")
def score_route(req: RouteScoreRequest):
    return engine.score_route_hub(
        req.direct_km,
        req.detour_pct,
        req.local_demand,
        req.conn_demand,
        req.free_slots,
        req.fare_advantage_pct,
    )


@app.post("/predict/hotel-limit")
def hotel_limit(req: HotelLimitRequest):
    return engine.recommend_hotel_limit(req.current_limit, req.monthly_occupancies)


@app.post("/simulate/monte-carlo")
def monte_carlo(req: MonteCarloRequest):
    return engine.monte_carlo_stress(req.starting_cash_inr, req.base_monthly_rev_inr, req.base_monthly_cost_inr, req.n_runs)
