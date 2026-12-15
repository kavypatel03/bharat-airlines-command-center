import { env } from '../config/env.js';
import mlWeights from '../config/mlWeights.json';

export const CUSTOMER_SEGMENTS = [
  'CORPORATE',
  'FAMILY',
  'MIGRANT_WORKER',
  'SENIOR',
  'STUDENT',
  'TOURIST',
] as const;

export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number];

export interface CustomerChoiceInput {
  segment: CustomerSegment;
  bharat_fare_inr: number;
  comp_fare_inr: number;
  bharat_rating: number;
  comp_rating: number;
  time_diff_min: number;
  loyalty_score: number;
  celebration_perk: number;
}

export interface CustomerChoicePrediction {
  source: 'PYTHON_FASTAPI_ML' | 'PYTHON_EXPORTED_WEIGHTS_ON_NODE';
  segment: CustomerSegment;
  bharat_choice_probability: number;
  uncertainty_band: {
    worst_case_prob: number;
    expected_prob: number;
    best_case_prob: number;
  };
}

export interface RouteHubScoreInput {
  direct_km: number;
  detour_pct: number;
  local_demand: number;
  conn_demand: number;
  free_slots: number;
  fare_advantage_pct: number;
}

export interface RouteHubScore {
  source: 'PYTHON_FASTAPI_ML' | 'NODE_HEURISTIC_FALLBACK';
  predicted_load_factor_pct: number;
  best_case_lf_pct: number;
  worst_case_lf_pct: number;
  hub_score_100: number;
}

export interface DynamicPriceInput {
  days_to_dep: number;
  curr_lf: number;
  holiday_flag: number;
  comp_ratio: number;
}

export interface DynamicPriceRecommendation {
  source: 'PYTHON_FASTAPI_ML' | 'PYTHON_EXPORTED_WEIGHTS_ON_NODE';
  optimal_price_multiplier: number;
  lower_multiplier: number;
  upper_multiplier: number;
  provenance: string;
}

function isValidInput(input: CustomerChoiceInput): boolean {
  return (
    CUSTOMER_SEGMENTS.includes(input.segment) &&
    Number.isFinite(input.bharat_fare_inr) &&
    input.bharat_fare_inr > 0 &&
    Number.isFinite(input.comp_fare_inr) &&
    input.comp_fare_inr > 0 &&
    Number.isFinite(input.bharat_rating) &&
    input.bharat_rating >= 0 &&
    input.bharat_rating <= 5 &&
    Number.isFinite(input.comp_rating) &&
    input.comp_rating >= 0 &&
    input.comp_rating <= 5 &&
    Number.isFinite(input.time_diff_min) &&
    Math.abs(input.time_diff_min) <= 1440 &&
    Number.isFinite(input.loyalty_score) &&
    input.loyalty_score >= 0 &&
    input.loyalty_score <= 1 &&
    (input.celebration_perk === 0 || input.celebration_perk === 1)
  );
}

function exportedWeightsPrediction(input: CustomerChoiceInput): CustomerChoicePrediction {
  const config = mlWeights.customer_choice;
  const segmentIndex = config.segments.indexOf(input.segment);
  let logit = config.intercept + (segmentIndex >= 0 ? config.coef[segmentIndex] : 0);
  const features = [
    input.bharat_fare_inr / input.comp_fare_inr,
    input.bharat_rating - input.comp_rating,
    Math.abs(input.time_diff_min),
    input.loyalty_score,
    input.celebration_perk,
  ];

  for (let index = 0; index < features.length; index += 1) {
    const standardized =
      (features[index] - config.scaler_mean[index]) / config.scaler_scale[index];
    logit += standardized * config.coef[config.segments.length + index];
  }

  const probability = Number((1 / (1 + Math.exp(-logit))).toFixed(4));
  return {
    source: 'PYTHON_EXPORTED_WEIGHTS_ON_NODE',
    segment: input.segment,
    bharat_choice_probability: probability,
    uncertainty_band: {
      worst_case_prob: Number(Math.max(0.02, probability - 0.09).toFixed(4)),
      expected_prob: probability,
      best_case_prob: Number(Math.min(0.98, probability + 0.09).toFixed(4)),
    },
  };
}

export async function predictCustomerChoice(
  input: CustomerChoiceInput
): Promise<CustomerChoicePrediction> {
  if (!isValidInput(input)) {
    throw new Error('Customer-choice model input is outside supported ranges.');
  }

  const mlBaseUrl = (process.env.ML_SERVICE_URL || env.mlServiceUrl).trim();
  if (!(env.isServerless && (!mlBaseUrl || mlBaseUrl.includes('127.0.0.1')))) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const base = mlBaseUrl.endsWith('/') ? mlBaseUrl : `${mlBaseUrl}/`;
      const response = await fetch(new URL('predict/customer-choice', base), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        signal: controller.signal,
      });
      if (response.ok) {
        const remote = (await response.json()) as Partial<CustomerChoicePrediction>;
        const probability = remote.bharat_choice_probability;
        if (
          remote.source === undefined &&
          typeof probability === 'number' &&
          Number.isFinite(probability) &&
          probability >= 0 &&
          probability <= 1
        ) {
          return {
            source: 'PYTHON_FASTAPI_ML',
            segment: input.segment,
            bharat_choice_probability: probability,
            uncertainty_band: remote.uncertainty_band ?? {
              worst_case_prob: Math.max(0.02, probability - 0.09),
              expected_prob: probability,
              best_case_prob: Math.min(0.98, probability + 0.09),
            },
          };
        }
      }
    } catch {
      // The exported model keeps demand simulation available when Python is offline.
    } finally {
      clearTimeout(timer);
    }
  }

  return exportedWeightsPrediction(input);
}

export async function scoreRouteHub(input: RouteHubScoreInput): Promise<RouteHubScore> {
  const values = Object.values(input);
  if (
    values.some((value) => !Number.isFinite(value)) ||
    input.direct_km <= 0 ||
    input.direct_km > 25000 ||
    input.detour_pct < 0 ||
    input.detour_pct > 200 ||
    input.local_demand < 0 ||
    input.local_demand > 1000000 ||
    input.conn_demand < 0 ||
    input.conn_demand > 1000000 ||
    input.free_slots < 0 ||
    input.free_slots > 1000 ||
    input.fare_advantage_pct < -100 ||
    input.fare_advantage_pct > 500
  ) {
    throw new Error('Route/hub model input is outside supported ranges.');
  }

  const mlBaseUrl = (process.env.ML_SERVICE_URL || env.mlServiceUrl).trim();
  if (!(env.isServerless && (!mlBaseUrl || mlBaseUrl.includes('127.0.0.1')))) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const base = mlBaseUrl.endsWith('/') ? mlBaseUrl : `${mlBaseUrl}/`;
      const response = await fetch(new URL('predict/route-hub-score', base), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        signal: controller.signal,
      });
      if (response.ok) {
        const remote = (await response.json()) as Partial<RouteHubScore>;
        if (
          typeof remote.predicted_load_factor_pct === 'number' &&
          Number.isFinite(remote.predicted_load_factor_pct)
        ) {
          return {
            source: 'PYTHON_FASTAPI_ML',
            predicted_load_factor_pct: remote.predicted_load_factor_pct,
            best_case_lf_pct: remote.best_case_lf_pct ?? remote.predicted_load_factor_pct,
            worst_case_lf_pct: remote.worst_case_lf_pct ?? remote.predicted_load_factor_pct,
            hub_score_100: remote.hub_score_100 ?? remote.predicted_load_factor_pct,
          };
        }
      }
    } catch {
      // Use the deterministic fallback when the optional Python service is unavailable.
    } finally {
      clearTimeout(timer);
    }
  }

  const predicted = Math.min(
    96,
    Math.max(
      32,
      52 -
        input.detour_pct * 1.15 +
        input.local_demand / 40 +
        input.conn_demand / 35 +
        input.free_slots * 0.45 +
        input.fare_advantage_pct * 0.75
    )
  );
  return {
    source: 'NODE_HEURISTIC_FALLBACK',
    predicted_load_factor_pct: Number(predicted.toFixed(1)),
    best_case_lf_pct: Number(Math.min(97, predicted + 7.5).toFixed(1)),
    worst_case_lf_pct: Number(Math.max(28, predicted - 9).toFixed(1)),
    hub_score_100: Number(Math.min(99, Math.max(10, predicted * 1.04 - input.detour_pct * 0.6)).toFixed(1)),
  };
}

export async function recommendDynamicPrice(
  input: DynamicPriceInput
): Promise<DynamicPriceRecommendation> {
  if (
    !Object.values(input).every(Number.isFinite) ||
    input.days_to_dep < 0 ||
    input.days_to_dep > 365 ||
    input.curr_lf < 0 ||
    input.curr_lf > 100 ||
    (input.holiday_flag !== 0 && input.holiday_flag !== 1) ||
    input.comp_ratio < 0.1 ||
    input.comp_ratio > 5
  ) {
    throw new Error('Dynamic-pricing model input is outside supported ranges.');
  }

  const mlBaseUrl = (process.env.ML_SERVICE_URL || env.mlServiceUrl).trim();
  if (!(env.isServerless && (!mlBaseUrl || mlBaseUrl.includes('127.0.0.1')))) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const base = mlBaseUrl.endsWith('/') ? mlBaseUrl : `${mlBaseUrl}/`;
      const response = await fetch(new URL('predict/dynamic-pricing', base), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        signal: controller.signal,
      });
      if (response.ok) {
        const remote = (await response.json()) as Partial<DynamicPriceRecommendation>;
        if (
          typeof remote.optimal_price_multiplier === 'number' &&
          Number.isFinite(remote.optimal_price_multiplier) &&
          remote.optimal_price_multiplier > 0
        ) {
          return {
            source: 'PYTHON_FASTAPI_ML',
            optimal_price_multiplier: remote.optimal_price_multiplier,
            lower_multiplier: remote.lower_multiplier ?? remote.optimal_price_multiplier,
            upper_multiplier: remote.upper_multiplier ?? remote.optimal_price_multiplier,
            provenance: remote.provenance ?? 'SIMULATED_SYNTHETIC_PRICING_BENCHMARK',
          };
        }
      }
    } catch {
      // The exported model keeps fare advice available when Python is offline.
    } finally {
      clearTimeout(timer);
    }
  }

  const config = mlWeights.dynamic_pricing;
  const features = [input.days_to_dep, input.curr_lf, input.holiday_flag, input.comp_ratio];
  let multiplier = config.intercept;
  for (let index = 0; index < features.length; index += 1) {
    multiplier +=
      ((features[index] - config.scaler_mean[index]) / config.scaler_scale[index]) *
      config.coef[index];
  }
  multiplier = Math.min(1.65, Math.max(0.75, multiplier));
  const mae = Number(
    (mlWeights.metrics.dynamic_pricing.ridge_mae_multiplier as number | undefined) ?? 0.08
  );
  return {
    source: 'PYTHON_EXPORTED_WEIGHTS_ON_NODE',
    optimal_price_multiplier: Number(multiplier.toFixed(3)),
    lower_multiplier: Number(Math.max(0.75, multiplier - mae).toFixed(3)),
    upper_multiplier: Number(Math.min(1.65, multiplier + mae).toFixed(3)),
    provenance: 'SIMULATED_SYNTHETIC_PRICING_BENCHMARK',
  };
}
