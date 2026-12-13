from __future__ import annotations

import numpy as np
import pandas as pd
import torch
import torch.nn as nn
import xgboost as xgb
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import accuracy_score, f1_score, mean_absolute_error, r2_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.compose import ColumnTransformer


SEGMENT_PROFILES = {
    "STUDENT": {"budget_inr": 19500, "price_weight": 0.78, "service_weight": 0.14, "time_weight": 0.08, "loyalty": 0.25},
    "FAMILY": {"budget_inr": 32000, "price_weight": 0.56, "service_weight": 0.28, "time_weight": 0.16, "loyalty": 0.48},
    "CORPORATE": {"budget_inr": 88000, "price_weight": 0.18, "service_weight": 0.42, "time_weight": 0.40, "loyalty": 0.72},
    "SENIOR": {"budget_inr": 36000, "price_weight": 0.42, "service_weight": 0.40, "time_weight": 0.18, "loyalty": 0.58},
    "TOURIST": {"budget_inr": 44000, "price_weight": 0.49, "service_weight": 0.35, "time_weight": 0.16, "loyalty": 0.35},
    "MIGRANT_WORKER": {"budget_inr": 17500, "price_weight": 0.82, "service_weight": 0.10, "time_weight": 0.08, "loyalty": 0.40},
}


class ChoiceUtilityNet(nn.Module):
    """Lightweight PyTorch neural choice scorer complementing scikit-learn LogisticRegression."""

    def __init__(self, in_features: int) -> None:
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(in_features, 24),
            nn.ReLU(),
            nn.Dropout(0.1),
            nn.Linear(24, 12),
            nn.ReLU(),
            nn.Linear(12, 1),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


class BharatAviationMLEngine:
    def __init__(self) -> None:
        self.rng = np.random.default_rng(42)
        self.model_metrics: dict[str, dict] = {}
        self._train_customer_choice_models()
        self._train_route_hub_model()
        self._train_pricing_elasticity_model()
        self._train_invoice_anomaly_detector()

    def _train_customer_choice_models(self) -> None:
        # Generate realistic synthetic aviation choice dataset across all 6 segments
        rows = []
        segments = list(SEGMENT_PROFILES.keys())
        for _ in range(1800):
            seg = self.rng.choice(segments)
            prof = SEGMENT_PROFILES[seg]
            fare_ratio = self.rng.uniform(0.65, 1.45)  # Bharat fare / Competitor fare
            service_diff = self.rng.uniform(-0.8, 1.0)  # Bharat rating - Competitor rating
            time_diff_min = self.rng.uniform(-90, 90)
            loyalty_score = np.clip(prof["loyalty"] + self.rng.normal(0, 0.12), 0, 1)
            celebration_perk = self.rng.choice([0, 1], p=[0.9, 0.1])

            utility = (
                -prof["price_weight"] * (fare_ratio - 1.0) * 3.8
                + prof["service_weight"] * service_diff * 1.9
                - prof["time_weight"] * (abs(time_diff_min) / 60.0) * 0.9
                + 0.85 * loyalty_score
                + 0.65 * celebration_perk
                + self.rng.normal(0, 0.35)
            )
            chose_bharat = 1 if utility > 0.15 else 0
            rows.append(
                {
                    "segment": seg,
                    "fare_ratio": fare_ratio,
                    "service_diff": service_diff,
                    "abs_time_diff_min": abs(time_diff_min),
                    "loyalty_score": loyalty_score,
                    "celebration_perk": celebration_perk,
                    "chose_bharat": chose_bharat,
                }
            )

        df = pd.DataFrame(rows)
        X = df[["segment", "fare_ratio", "service_diff", "abs_time_diff_min", "loyalty_score", "celebration_perk"]]
        y = df["chose_bharat"].to_numpy()

        # Strict split BEFORE fitting preprocessors!
        X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.22, random_state=42, stratify=y)

        pre = ColumnTransformer(
            [
                ("seg", OneHotEncoder(handle_unknown="ignore"), ["segment"]),
                ("num", StandardScaler(), ["fare_ratio", "service_diff", "abs_time_diff_min", "loyalty_score", "celebration_perk"]),
            ]
        )

        self.choice_pipeline = Pipeline([("pre", pre), ("clf", LogisticRegression(max_iter=500))])
        self.choice_pipeline.fit(X_train, y_train)
        lr_preds = self.choice_pipeline.predict(X_test)

        # Also train PyTorch neural choice net on transformed features
        X_train_t = torch.tensor(self.choice_pipeline.named_steps["pre"].transform(X_train), dtype=torch.float32)
        y_train_t = torch.tensor(y_train, dtype=torch.float32).unsqueeze(1)
        X_test_t = torch.tensor(self.choice_pipeline.named_steps["pre"].transform(X_test), dtype=torch.float32)

        torch.manual_seed(42)
        self.choice_torch_net = ChoiceUtilityNet(X_train_t.shape[1])
        opt = torch.optim.Adam(self.choice_torch_net.parameters(), lr=0.02)
        loss_fn = nn.BCEWithLogitsLoss()
        self.choice_torch_net.train()
        for _ in range(90):
            opt.zero_grad()
            loss = loss_fn(self.choice_torch_net(X_train_t), y_train_t)
            loss.backward()
            opt.step()

        self.choice_torch_net.eval()
        with torch.no_grad():
            torch_probs = torch.sigmoid(self.choice_torch_net(X_test_t)).squeeze(1).numpy()
        torch_preds = (torch_probs >= 0.5).astype(int)

        self.model_metrics["customer_choice"] = {
            "logistic_regression_accuracy": round(float(accuracy_score(y_test, lr_preds)), 4),
            "logistic_regression_f1": round(float(f1_score(y_test, lr_preds)), 4),
            "pytorch_mlp_accuracy": round(float(accuracy_score(y_test, torch_preds)), 4),
            "pytorch_mlp_f1": round(float(f1_score(y_test, torch_preds)), 4),
            "samples_trained": len(X_train),
            "samples_tested": len(X_test),
            "provenance": "SIMULATED_SYNTHETIC_CHOICE_BENCHMARK",
        }

    def _train_route_hub_model(self) -> None:
        rows = []
        for _ in range(900):
            direct_km = self.rng.uniform(1800, 14500)
            detour_pct = self.rng.uniform(1.0, 26.0)
            local_demand = self.rng.uniform(120, 850)
            conn_demand = self.rng.uniform(60, 420)
            free_slots = self.rng.uniform(1, 18)
            fare_advantage_pct = self.rng.uniform(-8, 24)

            expected_lf = np.clip(
                52.0
                - detour_pct * 1.15
                + (local_demand / 40.0)
                + (conn_demand / 35.0)
                + free_slots * 0.45
                + fare_advantage_pct * 0.75
                + self.rng.normal(0, 3.8),
                32.0,
                96.0,
            )
            rows.append(
                {
                    "direct_km": direct_km,
                    "detour_pct": detour_pct,
                    "local_demand": local_demand,
                    "conn_demand": conn_demand,
                    "free_slots": free_slots,
                    "fare_advantage_pct": fare_advantage_pct,
                    "expected_lf": expected_lf,
                }
            )
        df = pd.DataFrame(rows)
        X = df.drop(columns=["expected_lf"])
        y = df["expected_lf"]
        X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.2, random_state=42)

        self.route_xgb = xgb.XGBRegressor(n_estimators=90, max_depth=4, learning_rate=0.08, random_state=42)
        self.route_xgb.fit(X_train, y_train)
        preds = self.route_xgb.predict(X_test)

        self.model_metrics["route_hub_scorer"] = {
            "xgboost_mae_lf_pct": round(float(mean_absolute_error(y_test, preds)), 2),
            "xgboost_r2": round(float(r2_score(y_test, preds)), 4),
            "samples_trained": len(X_train),
        }

    def _train_pricing_elasticity_model(self) -> None:
        rows = []
        for _ in range(800):
            days_to_dep = self.rng.uniform(0, 90)
            curr_lf = self.rng.uniform(15, 96)
            holiday_flag = self.rng.choice([0, 1], p=[0.75, 0.25])
            comp_ratio = self.rng.uniform(0.75, 1.35)
            mult = np.clip(
                0.88 + (curr_lf / 180.0) + (0.28 if days_to_dep < 5 else 0.1 if days_to_dep < 14 else 0.0) + 0.14 * holiday_flag + (1.0 - comp_ratio) * 0.25 + self.rng.normal(0, 0.03),
                0.78,
                1.75,
            )
            rows.append(
                {
                    "days_to_dep": days_to_dep,
                    "curr_lf": curr_lf,
                    "holiday_flag": holiday_flag,
                    "comp_ratio": comp_ratio,
                    "optimal_mult": mult,
                }
            )
        df = pd.DataFrame(rows)
        X = df.drop(columns=["optimal_mult"])
        y = df["optimal_mult"]
        X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.2, random_state=42)
        self.pricing_ridge = Pipeline([("scaler", StandardScaler()), ("reg", Ridge(alpha=1.0))])
        self.pricing_ridge.fit(X_train, y_train)
        preds = self.pricing_ridge.predict(X_test)
        self.model_metrics["dynamic_pricing"] = {
            "ridge_mae_multiplier": round(float(mean_absolute_error(y_test, preds)), 4),
            "ridge_r2": round(float(r2_score(y_test, preds)), 4),
        }

    def _train_invoice_anomaly_detector(self) -> None:
        # Normal invoice cost ratios vs anomalies
        normal = self.rng.normal(loc=[0.76, 0.15, 0.09], scale=[0.04, 0.03, 0.02], size=(300, 3))
        self.invoice_iso = IsolationForest(contamination=0.06, random_state=42)
        self.invoice_iso.fit(normal)
        self.model_metrics["invoice_auditor"] = {"model": "IsolationForest", "training_invoices": 300}

    def predict_customer_choice(self, segment: str, bharat_fare_inr: float, comp_fare_inr: float, bharat_rating: float, comp_rating: float, time_diff_min: float, loyalty_score: float, celebration_perk: int) -> dict:
        row = pd.DataFrame(
            [
                {
                    "segment": segment,
                    "fare_ratio": bharat_fare_inr / max(1.0, comp_fare_inr),
                    "service_diff": bharat_rating - comp_rating,
                    "abs_time_diff_min": abs(time_diff_min),
                    "loyalty_score": loyalty_score,
                    "celebration_perk": celebration_perk,
                }
            ]
        )
        lr_prob = float(self.choice_pipeline.predict_proba(row)[0][1])
        X_t = torch.tensor(self.choice_pipeline.named_steps["pre"].transform(row), dtype=torch.float32)
        with torch.no_grad():
            nn_prob = float(torch.sigmoid(self.choice_torch_net(X_t)).item())
        blended = round((lr_prob + nn_prob) / 2.0, 4)
        return {
            "segment": segment,
            "bharat_choice_probability": blended,
            "uncertainty_band": {
                "worst_case_prob": round(max(0.02, blended - 0.09), 4),
                "expected_prob": blended,
                "best_case_prob": round(min(0.98, blended + 0.09), 4),
            },
            "models_detail": {"logistic_prob": round(lr_prob, 4), "pytorch_mlp_prob": round(nn_prob, 4)},
            "provenance": "SIMULATED_ML_MODEL",
        }

    def score_route_hub(self, direct_km: float, detour_pct: float, local_demand: float, conn_demand: float, free_slots: float, fare_advantage_pct: float) -> dict:
        X = pd.DataFrame(
            [
                {
                    "direct_km": direct_km,
                    "detour_pct": detour_pct,
                    "local_demand": local_demand,
                    "conn_demand": conn_demand,
                    "free_slots": free_slots,
                    "fare_advantage_pct": fare_advantage_pct,
                }
            ]
        )
        pred_lf = float(self.route_xgb.predict(X)[0])
        return {
            "predicted_load_factor_pct": round(pred_lf, 1),
            "best_case_lf_pct": round(min(97.0, pred_lf + 7.5), 1),
            "worst_case_lf_pct": round(max(28.0, pred_lf - 9.0), 1),
            "hub_score_100": round(min(99.0, max(10.0, pred_lf * 1.04 - detour_pct * 0.6)), 1),
        }

    def recommend_hotel_limit(self, current_limit: int, monthly_occupancies: list[float]) -> dict:
        # Smooth multi-season signal; never reacts to 1 single busy week!
        if len(monthly_occupancies) < 2:
            return {"recommended_limit": current_limit, "delta": 0, "reason": "Insufficient seasonal months; hold contract unchanged."}
        ewm = float(pd.Series(monthly_occupancies).ewm(alpha=0.35).mean().iloc[-1])
        if ewm > 0.84:
            return {"recommended_limit": current_limit + 2, "delta": 2, "ewm_occupancy": round(ewm, 3), "reason": "Sustained multi-month >84% occupancy; gradual +2 guarantee."}
        if ewm < 0.30 and current_limit > 8:
            return {"recommended_limit": current_limit - 2, "delta": -2, "ewm_occupancy": round(ewm, 3), "reason": "Sustained <30% seasonal occupancy; gradual -2 trim."}
        return {"recommended_limit": current_limit, "delta": 0, "ewm_occupancy": round(ewm, 3), "reason": "Seasonal occupancy balanced within target band."}

    def monte_carlo_stress(self, starting_cash_inr: float, base_monthly_rev_inr: float, base_monthly_cost_inr: float, n_runs: int = 1000) -> dict:
        fuel_shocks = self.rng.normal(1.06, 0.14, size=n_runs)
        demand_shocks = self.rng.normal(0.97, 0.09, size=n_runs)
        fx_shocks = self.rng.normal(1.03, 0.05, size=n_runs)
        aog_penalties = self.rng.binomial(1, 0.18, size=n_runs) * 38000000

        monthly_net = (base_monthly_rev_inr * demand_shocks) - (
            base_monthly_cost_inr * (0.36 * fuel_shocks + 0.24 * fx_shocks + 0.40) + aog_penalties
        )
        cash_12m = starting_cash_inr + monthly_net * 12
        return {
            "runs": n_runs,
            "p10_worst_case_12m_cash_inr": round(float(np.percentile(cash_12m, 10))),
            "p50_expected_12m_cash_inr": round(float(np.percentile(cash_12m, 50))),
            "p90_best_case_12m_cash_inr": round(float(np.percentile(cash_12m, 90))),
            "probability_cash_below_zero": round(float(np.mean(cash_12m <= 0)), 4),
        }
