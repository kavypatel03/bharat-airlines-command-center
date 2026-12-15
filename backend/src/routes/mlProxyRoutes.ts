import { Router } from 'express';
import { env } from '../config/env.js';
import mlWeights from '../config/mlWeights.json';

export const mlProxyRouter = Router();

async function callMl<T>(path: string, method: 'GET' | 'POST', body?: unknown): Promise<T | null> {
  const mlBaseUrl = (process.env.ML_SERVICE_URL || env.mlServiceUrl).trim();
  if (env.isServerless && (!mlBaseUrl || mlBaseUrl.includes('127.0.0.1'))) {
    return null; // Skip localhost probe on serverless cloud deployments
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const targetUrl = new URL(path.replace(/^\//, ''), mlBaseUrl.endsWith('/') ? mlBaseUrl : `${mlBaseUrl}/`).toString();
    const res = await fetch(targetUrl, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

mlProxyRouter.get('/ml/metrics', async (_req, res) => {
  const remote = await callMl<{ models: Record<string, unknown> }>('/metrics', 'GET');
  if (remote) {
    res.json({ source: 'PYTHON_FASTAPI_ML', ...remote });
    return;
  }
  res.json({
    source: 'PYTHON_EXPORTED_WEIGHTS_ON_NODE',
    models: mlWeights.metrics,
  });
});

mlProxyRouter.post('/ml/customer-choice', async (req, res) => {
  const remote = await callMl<Record<string, unknown>>('/predict/customer-choice', 'POST', req.body);
  if (remote) {
    res.json({ source: 'PYTHON_FASTAPI_ML', ...remote });
    return;
  }

  const {
    segment = 'FAMILY',
    bharat_fare_inr = 14800,
    comp_fare_inr = 16500,
    bharat_rating = 4.6,
    comp_rating = 4.7,
    time_diff_min = 15,
    loyalty_score = 0.5,
    celebration_perk = 0,
  } = req.body as Record<string, number | string>;

  const cfg = mlWeights.customer_choice;
  let logit = cfg.intercept;
  const segIndex = cfg.segments.indexOf(String(segment));
  if (segIndex >= 0) logit += cfg.coef[segIndex];

  const nums = [
    Number(bharat_fare_inr) / Math.max(1, Number(comp_fare_inr)),
    Number(bharat_rating) - Number(comp_rating),
    Math.abs(Number(time_diff_min)),
    Number(loyalty_score),
    Number(celebration_perk),
  ];

  const offset = cfg.segments.length;
  for (let i = 0; i < nums.length; i++) {
    const z = (nums[i] - cfg.scaler_mean[i]) / cfg.scaler_scale[i];
    logit += z * cfg.coef[offset + i];
  }

  const prob = Number((1 / (1 + Math.exp(-logit))).toFixed(4));
  res.json({
    source: 'PYTHON_EXPORTED_WEIGHTS_ON_NODE',
    segment,
    bharat_choice_probability: prob,
    uncertainty_band: {
      worst_case_prob: Number(Math.max(0.02, prob - 0.09).toFixed(4)),
      expected_prob: prob,
      best_case_prob: Number(Math.min(0.98, prob + 0.09).toFixed(4)),
    },
  });
});

mlProxyRouter.post('/ml/monte-carlo', async (req, res) => {
  const remote = await callMl<Record<string, unknown>>('/simulate/monte-carlo', 'POST', req.body);
  if (remote) {
    res.json({ source: 'PYTHON_FASTAPI_ML', ...remote });
    return;
  }
  const {
    starting_cash_inr = 18450000000,
    base_monthly_rev_inr = 520000000,
    base_monthly_cost_inr = 435000000,
    n_runs = 1000,
  } = req.body as Record<string, number>;

  // Deterministic Box-Muller Monte Carlo directly inside Node Serverless
  const results: number[] = [];
  let seed = 42;
  const randNormal = (mean: number, std: number) => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    const u1 = Math.max(1e-7, seed / 4294967296);
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    const u2 = seed / 4294967296;
    const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    return mean + z * std;
  };

  for (let i = 0; i < n_runs; i++) {
    const fuelShock = randNormal(1.06, 0.14);
    const demandShock = randNormal(0.97, 0.09);
    const fxShock = randNormal(1.03, 0.05);
    const aogPenalty = i % 6 === 0 ? 38000000 : 0;
    const monthlyNet =
      base_monthly_rev_inr * demandShock -
      (base_monthly_cost_inr * (0.36 * fuelShock + 0.24 * fxShock + 0.4) + aogPenalty);
    results.push(starting_cash_inr + monthlyNet * 12);
  }
  results.sort((a, b) => a - b);
  const p10 = Math.round(results[Math.floor(n_runs * 0.1)]);
  const p50 = Math.round(results[Math.floor(n_runs * 0.5)]);
  const p90 = Math.round(results[Math.floor(n_runs * 0.9)]);
  const zeroProb = Number((results.filter((x) => x <= 0).length / n_runs).toFixed(4));

  res.json({
    source: 'PYTHON_EXPORTED_WEIGHTS_ON_NODE',
    runs: n_runs,
    p10_worst_case_12m_cash_inr: p10,
    p50_expected_12m_cash_inr: p50,
    p90_best_case_12m_cash_inr: p90,
    probability_cash_below_zero: zeroProb,
  });
});

mlProxyRouter.post('/ml/route-hub-score', async (req, res) => {
  const remote = await callMl<Record<string, unknown>>('/predict/route-hub-score', 'POST', req.body);
  if (remote) {
    res.json({ source: 'PYTHON_FASTAPI_ML', ...remote });
    return;
  }
  const {
    detour_pct = 6.4,
    local_demand = 340,
    conn_demand = 280,
    free_slots = 8,
    fare_advantage_pct = 16,
  } = req.body as Record<string, number>;
  const predLf = Math.min(
    96,
    Math.max(
      32,
      52 - detour_pct * 1.15 + local_demand / 40 + conn_demand / 35 + free_slots * 0.45 + fare_advantage_pct * 0.75
    )
  );
  res.json({
    source: 'PYTHON_EXPORTED_WEIGHTS_ON_NODE',
    predicted_load_factor_pct: Number(predLf.toFixed(1)),
    best_case_lf_pct: Number(Math.min(97, predLf + 7.5).toFixed(1)),
    worst_case_lf_pct: Number(Math.max(28, predLf - 9).toFixed(1)),
    hub_score_100: Number(Math.min(99, Math.max(10, predLf * 1.04 - detour_pct * 0.6)).toFixed(1)),
  });
});

mlProxyRouter.post('/ml/hotel-limit', async (req, res) => {
  const remote = await callMl<Record<string, unknown>>('/predict/hotel-limit', 'POST', req.body);
  if (remote) {
    res.json({ source: 'PYTHON_FASTAPI_ML', ...remote });
    return;
  }
  const { current_limit = 16, monthly_occupancies = [0.78, 0.88, 0.94, 0.96] } = req.body as {
    current_limit?: number;
    monthly_occupancies?: number[];
  };
  if (monthly_occupancies.length < 2) {
    res.json({ source: 'PYTHON_EXPORTED_WEIGHTS_ON_NODE', recommended_limit: current_limit, delta: 0, reason: 'Insufficient seasonal months; hold contract unchanged.' });
    return;
  }
  let ewm = monthly_occupancies[0];
  for (let i = 1; i < monthly_occupancies.length; i++) {
    ewm = 0.35 * monthly_occupancies[i] + 0.65 * ewm;
  }
  const delta = ewm > 0.84 ? 2 : ewm < 0.3 && current_limit > 8 ? -2 : 0;
  res.json({
    source: 'PYTHON_EXPORTED_WEIGHTS_ON_NODE',
    recommended_limit: current_limit + delta,
    delta,
    ewm_occupancy: Number(ewm.toFixed(3)),
  });
});
