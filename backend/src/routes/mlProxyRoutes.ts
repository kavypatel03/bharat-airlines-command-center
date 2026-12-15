import { Router } from 'express';
import { env } from '../config/env.js';
import mlWeights from '../config/mlWeights.json' with { type: 'json' };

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
