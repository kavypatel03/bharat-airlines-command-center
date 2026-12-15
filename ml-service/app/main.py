from fastapi import FastAPI
from typing import Annotated, Literal
from pydantic import BaseModel, Field
from app.ml_engines import BharatAviationMLEngine

app = FastAPI(title="Bharat Airlines ML Service", version="1.0.0")
engine = BharatAviationMLEngine()


class ChoiceRequest(BaseModel):
    segment: Literal["STUDENT", "FAMILY", "CORPORATE", "SENIOR", "TOURIST", "MIGRANT_WORKER"] = "FAMILY"
    bharat_fare_inr: float = Field(default=14800, gt=0, le=10000000)
    comp_fare_inr: float = Field(default=16500, gt=0, le=10000000)
    bharat_rating: float = Field(default=4.6, ge=0, le=5)
    comp_rating: float = Field(default=4.7, ge=0, le=5)
    time_diff_min: float = Field(default=15, ge=-1440, le=1440)
    loyalty_score: float = Field(default=0.5, ge=0, le=1)
    celebration_perk: int = Field(default=0, ge=0, le=1)


class RouteScoreRequest(BaseModel):
    direct_km: float = Field(default=10500, gt=0, le=25000)
    detour_pct: float = Field(default=6.4, ge=0, le=200)
    local_demand: float = Field(default=340, ge=0, le=1000000)
    conn_demand: float = Field(default=280, ge=0, le=1000000)
    free_slots: float = Field(default=8, ge=0, le=1000)
    fare_advantage_pct: float = Field(default=16, ge=-100, le=500)

class PricingRequest(BaseModel):
    days_to_dep: float = Field(default=21, ge=0, le=365)
    curr_lf: float = Field(default=65, ge=0, le=100)
    holiday_flag: int = Field(default=0, ge=0, le=1)
    comp_ratio: float = Field(default=1, ge=0.1, le=5)


class HotelLimitRequest(BaseModel):
    current_limit: int = Field(default=16, ge=0, le=10000)
    monthly_occupancies: list[Annotated[float, Field(ge=0, le=1)]] = Field(
        default=[0.78, 0.88, 0.94, 0.96], max_length=120
    )


class MonteCarloRequest(BaseModel):
    starting_cash_inr: float = Field(default=18450000000, ge=0, le=1e15)
    base_monthly_rev_inr: float = Field(default=520000000, ge=0, le=1e15)
    base_monthly_cost_inr: float = Field(default=435000000, ge=0, le=1e15)
    n_runs: int = Field(default=1000, ge=100, le=10000)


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

@app.post("/predict/dynamic-pricing")
def dynamic_pricing(req: PricingRequest):
    return engine.recommend_dynamic_price(
        req.days_to_dep,
        req.curr_lf,
        req.holiday_flag,
        req.comp_ratio,
    )


@app.post("/predict/hotel-limit")
def hotel_limit(req: HotelLimitRequest):
    return engine.recommend_hotel_limit(req.current_limit, req.monthly_occupancies)


@app.post("/simulate/monte-carlo")
def monte_carlo(req: MonteCarloRequest):
    return engine.monte_carlo_stress(req.starting_cash_inr, req.base_monthly_rev_inr, req.base_monthly_cost_inr, req.n_runs)
