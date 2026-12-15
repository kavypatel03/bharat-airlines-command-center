import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import mlWeights from '../config/mlWeights.json';
import {
  CUSTOMER_SEGMENTS,
  predictCustomerChoice,
  recommendDynamicPrice,
  scoreRouteHub,
} from '../engines/mlInferenceEngine.js';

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
  const parsed = z.object({
    segment: z.enum(CUSTOMER_SEGMENTS).default('FAMILY'),
    bharat_fare_inr: z.number().finite().positive().default(14800),
    comp_fare_inr: z.number().finite().positive().default(16500),
    bharat_rating: z.number().finite().min(0).max(5).default(4.6),
    comp_rating: z.number().finite().min(0).max(5).default(4.7),
    time_diff_min: z.number().finite().min(-1440).max(1440).default(15),
    loyalty_score: z.number().finite().min(0).max(1).default(0.5),
    celebration_perk: z.number().int().min(0).max(1).default(0),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid customer-choice input', details: parsed.error.issues });
    return;
  }

  try {
    res.json(await predictCustomerChoice(parsed.data));
  } catch (error) {
    res.status(502).json({ error: (error as Error).message });
  }
});

mlProxyRouter.post('/ml/monte-carlo', async (req, res) => {
  const parsed = z.object({
    starting_cash_inr: z.number().finite().min(0).max(1e15).default(18450000000),
    base_monthly_rev_inr: z.number().finite().min(0).max(1e15).default(520000000),
    base_monthly_cost_inr: z.number().finite().min(0).max(1e15).default(435000000),
    n_runs: z.number().int().min(100).max(10000).default(1000),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid Monte Carlo input', details: parsed.error.issues });
    return;
  }
  const remote = await callMl<Record<string, unknown>>('/simulate/monte-carlo', 'POST', parsed.data);
  if (remote) {
    res.json({ source: 'PYTHON_FASTAPI_ML', ...remote });
    return;
  }
  const { starting_cash_inr, base_monthly_rev_inr, base_monthly_cost_inr, n_runs } = parsed.data;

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
  const parsed = z.object({
    direct_km: z.number().finite().positive().max(25000).default(10500),
    detour_pct: z.number().finite().min(0).max(200).default(6.4),
    local_demand: z.number().finite().min(0).max(1000000).default(340),
    conn_demand: z.number().finite().min(0).max(1000000).default(280),
    free_slots: z.number().finite().min(0).max(1000).default(8),
    fare_advantage_pct: z.number().finite().min(-100).max(500).default(16),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid route/hub scoring input', details: parsed.error.issues });
    return;
  }
  res.json(await scoreRouteHub(parsed.data));
});

mlProxyRouter.post('/ml/dynamic-pricing', async (req, res) => {
  const parsed = z.object({
    days_to_dep: z.number().finite().min(0).max(365).default(21),
    curr_lf: z.number().finite().min(0).max(100).default(65),
    holiday_flag: z.number().int().min(0).max(1).default(0),
    comp_ratio: z.number().finite().min(0.1).max(5).default(1),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid dynamic-pricing input', details: parsed.error.issues });
    return;
  }
  res.json(await recommendDynamicPrice(parsed.data));
});

mlProxyRouter.post('/ml/hotel-limit', async (req, res) => {
  const parsed = z.object({
    current_limit: z.number().int().min(0).max(10000).default(16),
    monthly_occupancies: z.array(z.number().finite().min(0).max(1)).max(120).default([0.78, 0.88, 0.94, 0.96]),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid hotel-limit input', details: parsed.error.issues });
    return;
  }
  const remote = await callMl<Record<string, unknown>>('/predict/hotel-limit', 'POST', parsed.data);
  if (remote) {
    res.json({ source: 'PYTHON_FASTAPI_ML', ...remote });
    return;
  }
  const { current_limit, monthly_occupancies } = parsed.data;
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
