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
