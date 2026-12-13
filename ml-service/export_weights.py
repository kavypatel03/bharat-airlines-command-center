import json
from pathlib import Path
from app.ml_engines import BharatAviationMLEngine

engine = BharatAviationMLEngine()

pre = engine.choice_pipeline.named_steps["pre"]
clf = engine.choice_pipeline.named_steps["clf"]
ohe = pre.named_transformers_["seg"]
scaler = pre.named_transformers_["num"]

pricing_scaler = engine.pricing_ridge.named_steps["scaler"]
pricing_reg = engine.pricing_ridge.named_steps["reg"]

payload = {
    "metrics": engine.model_metrics,
    "customer_choice": {
        "segments": [str(x) for x in ohe.categories_[0]],
        "numeric_features": ["fare_ratio", "service_diff", "abs_time_diff_min", "loyalty_score", "celebration_perk"],
        "scaler_mean": [round(float(x), 6) for x in scaler.mean_],
        "scaler_scale": [round(float(x), 6) for x in scaler.scale_],
        "coef": [round(float(x), 6) for x in clf.coef_[0]],
        "intercept": round(float(clf.intercept_[0]), 6),
    },
    "dynamic_pricing": {
        "features": ["days_to_dep", "curr_lf", "holiday_flag", "comp_ratio"],
        "scaler_mean": [round(float(x), 6) for x in pricing_scaler.mean_],
        "scaler_scale": [round(float(x), 6) for x in pricing_scaler.scale_],
        "coef": [round(float(x), 6) for x in pricing_reg.coef_],
        "intercept": round(float(pricing_reg.intercept_), 6),
    },
}

out_path = Path(__file__).resolve().parent.parent / "backend" / "src" / "config" / "mlWeights.json"
out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
print(f"Exported trained ML weights to {out_path}")
