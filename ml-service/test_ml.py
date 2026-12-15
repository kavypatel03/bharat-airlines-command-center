from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health_and_metrics():
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True
    assert body["metrics"]["customer_choice"]["logistic_regression_accuracy"] > 0.70


def test_customer_choice_and_monte_carlo():
    c = client.post(
        "/predict/customer-choice",
        json={
            "segment": "FAMILY",
            "bharat_fare_inr": 13500,
            "comp_fare_inr": 16200,
            "bharat_rating": 4.7,
            "comp_rating": 4.6,
            "time_diff_min": 15,
            "loyalty_score": 0.6,
            "celebration_perk": 1,
        },
    )
    assert c.status_code == 200
    assert 0.0 < c.json()["bharat_choice_probability"] < 1.0

    mc = client.post(
        "/simulate/monte-carlo",
        json={"starting_cash_inr": 18000000000, "base_monthly_rev_inr": 500000000, "base_monthly_cost_inr": 420000000, "n_runs": 500},
    )
    assert mc.status_code == 200
    d = mc.json()
    assert d["p90_best_case_12m_cash_inr"] >= d["p50_expected_12m_cash_inr"] >= d["p10_worst_case_12m_cash_inr"]


def test_route_hub_score_and_hotel_limit():
    r = client.post(
        "/predict/route-hub-score",
        json={
            "direct_km": 10500,
            "detour_pct": 6.4,
            "local_demand": 340,
            "conn_demand": 280,
            "free_slots": 8,
            "fare_advantage_pct": 16,
        },
    )
    assert r.status_code == 200
    assert 20.0 <= r.json()["predicted_load_factor_pct"] <= 99.0

    h = client.post(
        "/predict/hotel-limit",
        json={"current_limit": 16, "monthly_occupancies": [0.78, 0.88, 0.94, 0.96]},
    )
    assert h.status_code == 200
    assert h.json()["recommended_limit"] == 18

    low_demand = client.post(
        "/predict/dynamic-pricing",
        json={"days_to_dep": 21, "curr_lf": 28, "holiday_flag": 0, "comp_ratio": 1.0},
    )
    high_demand = client.post(
        "/predict/dynamic-pricing",
        json={"days_to_dep": 21, "curr_lf": 88, "holiday_flag": 1, "comp_ratio": 1.0},
    )
    assert low_demand.status_code == 200
    assert high_demand.status_code == 200
    assert low_demand.json()["optimal_price_multiplier"] < high_demand.json()["optimal_price_multiplier"]
    assert low_demand.json()["lower_multiplier"] <= low_demand.json()["optimal_price_multiplier"]


def test_model_rejects_out_of_domain_inputs():
    choice = client.post(
        "/predict/customer-choice",
        json={"segment": "UNSUPPORTED", "bharat_fare_inr": -1},
    )
    assert choice.status_code == 422

    hotel = client.post(
        "/predict/hotel-limit",
        json={"current_limit": 16, "monthly_occupancies": [0.8, 1.4]},
    )
    assert hotel.status_code == 422

    pricing = client.post(
        "/predict/dynamic-pricing",
        json={"days_to_dep": 400, "curr_lf": 101},
    )
    assert pricing.status_code == 422

    monte_carlo = client.post(
        "/simulate/monte-carlo",
        json={"starting_cash_inr": 1000, "n_runs": 1000000},
    )
    assert monte_carlo.status_code == 422
