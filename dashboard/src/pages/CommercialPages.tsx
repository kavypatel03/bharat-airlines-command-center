import React, { useEffect, useState } from 'react';
import { Sparkles, Building2, Hotel, Bus, BrainCircuit, Ticket } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { apiGet, apiPost, formatINR } from '../api/client.js';
import { ProvenanceBadge, TermTooltip } from '../components/AviationUi.js';

interface CommercialData {
  bookings: Array<{
    pnr: string;
    flightNumber: string;
    routeCode: string;
    travelDate: string;
    cabin: string;
    status: string;
    source: string;
    customerSegment: string;
    pricing: { totalAmountINR: number };
    celebration?: { hasCelebration: boolean; type?: string; cakeAndBouquetCostINR: number };
    doorToDoor?: { enabled: boolean; pickupCity?: string; pickupMode?: string; totalPackageSavingINR: number };
  }>;
  celebrationBookings: Array<{ pnr: string; flightNumber: string; passengers?: Array<{ fullName: string }>; celebration: { type?: string; birthdayDiscountAppliedINR: number; cakeAndBouquetCostINR: number } }>;
  segmentBreakdown: Array<{ segment: string; count: number; revenueINR: number }>;
  hotels: Array<{
    _id: string;
    city: string;
    airportIata: string;
    hotelName: string;
    isCrewOnlyBlock: boolean;
    guaranteedRoomLimit: number;
    roomsBooked: number;
    ourRatePerNightINR: number;
    realWebsitePriceINR: number;
    releaseHoursBefore: number;
    penaltyPerRoomINR: number;
    backupHotelName: string;
    mlSuggestedLimit: number;
    mlAdjustmentReason: string;
  }>;
  sharedBuses: Array<{ originCity: string; hubIata: string; travelDate: string; bookedPassengers: number; minThreshold: number; maxCapacity: number; status: string; pricePerSeatINR: number }>;
  partners: Array<{ partnerName: string; commissionPct: number; conversionRatePct: number; consentedUserPoolCount: number; cancelledSeatsSoldCount: number; revenueGeneratedINR: number }>;
  corporateAccounts: Array<{
    _id: string;
    companyName: string;
    gstin: string;
    exclusiveDiscountPct: number;
    contractYears: number;
    annualContractValueINR: number;
    spentToDateINR: number;
    employees: Array<{ fullName: string; email: string; role: string }>;
    approvalRequests: Array<{ requestId: string; employeeName: string; routeCode: string; status: string; policyCompliant: boolean; estimatedTotalINR: number }>;
    monthlyInvoices: Array<{ invoiceNo: string; billingMonth: string; totalINR: number }>;
  }>;
}

export const CommercialPages: React.FC<{ activeSection: 'PRICING' | 'BOOKINGS' | 'CORPORATE' | 'HOTELS_PARTNERS' }> = ({
  activeSection,
}) => {
  const [data, setData] = useState<CommercialData | null>(null);
  const [mlMetrics, setMlMetrics] = useState<{ source: string; models: Record<string, Record<string, number | string>> } | null>(null);
  const [choiceTest, setChoiceTest] = useState({ segment: 'FAMILY', bharat_fare_inr: 13800, comp_fare_inr: 15900, celebration_perk: 1 });
  const [choiceOut, setChoiceOut] = useState<{ bharat_choice_probability: number; uncertainty_band: { worst_case_prob: number; expected_prob: number; best_case_prob: number } } | null>(null);

  useEffect(() => {
    void apiGet<CommercialData>('/admin/commercial-monitor').then(setData);
    void apiGet<typeof mlMetrics>('/ml/metrics').then(setMlMetrics);
  }, [activeSection]);

  const runChoicePred = async () => {
    const res = await apiPost<typeof choiceOut>('/ml/customer-choice', choiceTest);
    setChoiceOut(res);
  };

  if (!data) return <div className="p-6 text-sm opacity-75">Loading commercial telemetry...</div>;

  return (
    <div className="space-y-6">
      {activeSection === 'PRICING' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="font-heading text-3xl font-bold">Pricing, Segments &amp; Python ML Accuracy</h1>
              <p className="text-xs opacity-75">6-segment customer choice simulator (Neural MLP + Logistic Regression) with uncertainty bands.</p>
            </div>
            <ProvenanceBadge type="SIMULATED" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bh-card p-5 space-y-3">
              <h2 className="font-heading text-xl font-bold flex items-center gap-2"><BrainCircuit className="w-5 h-5 text-[#C9A24B]" /> Customer Choice ML Lab</h2>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <select value={choiceTest.segment} onChange={(e) => setChoiceTest((p) => ({ ...p, segment: e.target.value }))} className="p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent">
                  {['STUDENT', 'FAMILY', 'CORPORATE', 'SENIOR', 'TOURIST', 'MIGRANT_WORKER'].map((s) => (
                    <option key={s} value={s} className="text-black">{s}</option>
                  ))}
                </select>
                <input type="number" value={choiceTest.bharat_fare_inr} onChange={(e) => setChoiceTest((p) => ({ ...p, bharat_fare_inr: Number(e.target.value) }))} className="p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent" placeholder="Bharat Fare" />
                <input type="number" value={choiceTest.comp_fare_inr} onChange={(e) => setChoiceTest((p) => ({ ...p, comp_fare_inr: Number(e.target.value) }))} className="p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent" placeholder="Competitor Fare" />
                <button onClick={runChoicePred} className="bh-btn-primary font-semibold">Predict Choice Share</button>
              </div>
              {choiceOut && (
                <div className="p-3.5 rounded-xl bg-[#47143D]/10 border border-[#C9A24B]/35 text-xs space-y-1">
                  <div className="text-sm font-bold">Predicted Bharat Airlines Win Probability: {(choiceOut.bharat_choice_probability * 100).toFixed(1)}%</div>
                  <div>Uncertainty Range: Worst {(choiceOut.uncertainty_band.worst_case_prob * 100).toFixed(1)}% — Best {(choiceOut.uncertainty_band.best_case_prob * 100).toFixed(1)}%</div>
                </div>
              )}
              {mlMetrics && (
                <div className="p-3 rounded-xl bg-black/5 dark:bg-white/5 text-xs space-y-1">
                  <div className="font-bold text-[#C9A24B]">Model Validation Accuracy ({mlMetrics.source})</div>
                  <div>Customer Choice LogReg Acc: {String(mlMetrics.models?.customer_choice?.logistic_regression_accuracy ?? 'N/A')} · Neural MLP Acc: {String(mlMetrics.models?.customer_choice?.mlp_accuracy ?? mlMetrics.models?.customer_choice?.pytorch_mlp_accuracy ?? 'N/A')}</div>
                  <div>Route Hub XGBoost R²: {String(mlMetrics.models?.route_hub_scorer?.xgboost_r2 ?? 'N/A')} · Dynamic Pricing R²: {String(mlMetrics.models?.dynamic_pricing?.ridge_r2 ?? 'N/A')}</div>
                </div>
              )}
            </div>

            <div className="bh-card p-5">
              <h2 className="font-heading text-xl font-bold mb-3">Revenue by Simulated Customer Segment</h2>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.segmentBreakdown}>
                    <XAxis dataKey="segment" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Bar dataKey="revenueINR" fill="#47143D" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}

      {activeSection === 'BOOKINGS' && (
        <>
          <h1 className="font-heading text-3xl font-bold">Live Bookings &amp; Celebration Surprises</h1>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bh-card p-5">
              <h2 className="font-heading text-xl font-bold mb-3 flex items-center gap-2"><Ticket className="w-5 h-5 text-[#C9A24B]" /> Unified Booking Monitor (Website + ML + Corporate)</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-[#C9A24B]/30 opacity-75">
                      <th className="py-2 pr-3">PNR</th>
                      <th className="py-2 pr-3">Flight</th>
                      <th className="py-2 pr-3">Cabin</th>
                      <th className="py-2 pr-3">Source</th>
                      <th className="py-2 pr-3">Total</th>
                      <th className="py-2">Status &amp; Perks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.bookings.slice(0, 25).map((b) => (
                      <tr key={b.pnr} className="border-b border-[#C9A24B]/15">
                        <td className="py-2 pr-3 font-mono-code font-bold">{b.pnr}</td>
                        <td className="py-2 pr-3">{b.flightNumber} ({b.routeCode})</td>
                        <td className="py-2 pr-3">{b.cabin}</td>
                        <td className="py-2 pr-3">{b.source}</td>
                        <td className="py-2 pr-3 font-mono-code">{formatINR(b.pricing.totalAmountINR)}</td>
                        <td className="py-2">
                          <span className="px-2 py-0.5 rounded-full bg-[#47143D]/10 font-semibold mr-1">{b.status}</span>
                          {b.celebration?.hasCelebration && <span className="text-[#C9A24B] font-bold">🎂 Cake+Porter</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bh-card p-5 space-y-3 text-xs">
              <h2 className="font-heading text-xl font-bold flex items-center gap-2"><Sparkles className="w-5 h-5 text-[#C9A24B]" /> Passport-Verified Celebrations</h2>
              <p className="opacity-75">Automatic ₹1,000–₹1,500 cake + bouquet load, 2-person airport welcome + porter, and capped 50% birthday empty-seat discount.</p>
              {data.celebrationBookings.length === 0 ? (
                <p className="opacity-70">Book with Demo Profile (Dec 14 DOB) on the Customer Website to trigger live celebration tracking!</p>
              ) : (
                data.celebrationBookings.map((cb) => (
                  <div key={cb.pnr} className="p-3 rounded-xl border border-[#C9A24B]/40 bg-[#C9A24B]/10 space-y-1">
                    <div className="font-bold">{cb.pnr} · {cb.flightNumber} ({cb.celebration.type})</div>
                    <div>Cake &amp; Bouquet Cost: {formatINR(cb.celebration.cakeAndBouquetCostINR)}</div>
                    <div>Birthday Discount: {formatINR(cb.celebration.birthdayDiscountAppliedINR)}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}

      {activeSection === 'CORPORATE' && (
        <>
          <h1 className="font-heading text-3xl font-bold">Corporate Accounts &amp; 5-Year Contracts</h1>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {data.corporateAccounts.map((ca) => (
              <div key={ca._id} className="bh-card p-5 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <div className="font-heading text-2xl font-bold flex items-center gap-2"><Building2 className="w-5 h-5 text-[#C9A24B]" /> {ca.companyName}</div>
                  <span className="px-2.5 py-0.5 rounded-full bg-[#47143D] text-[#C9A24B] font-semibold">{ca.exclusiveDiscountPct}% · {ca.contractYears}Y Exclusive</span>
                </div>
                <div>GSTIN: <span className="font-mono-code">{ca.gstin}</span> · Annual Contract: {formatINR(ca.annualContractValueINR, true)} · Spent: {formatINR(ca.spentToDateINR, true)}</div>
                <div className="pt-2 border-t border-[#C9A24B]/25">
                  <strong>Pending / Recent Employee Approvals ({ca.approvalRequests.length}):</strong>
                  {ca.approvalRequests.slice(0, 4).map((r) => (
                    <div key={r.requestId} className="mt-1 p-2 rounded-lg bg-black/5 dark:bg-white/5 flex justify-between">
                      <span>{r.employeeName} · {r.routeCode} ({r.status})</span>
                      <span className="font-mono-code">{formatINR(r.estimatedTotalINR)}</span>
                    </div>
                  ))}
                </div>
                <div className="pt-1">
                  <strong>Monthly GST Invoices:</strong> {ca.monthlyInvoices.map((inv) => `${inv.invoiceNo} (${formatINR(inv.totalINR)})`).join(', ')}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {activeSection === 'HOTELS_PARTNERS' && (
        <>
          <h1 className="font-heading text-3xl font-bold">Hotel Guarantees, Shared Buses &amp; Partner Channels</h1>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bh-card p-5 space-y-3 text-xs">
              <h2 className="font-heading text-xl font-bold flex items-center gap-2"><Hotel className="w-5 h-5 text-[#C9A24B]" /> <TermTooltip term="Guarantee Contract">Customer Hotel Guarantee Contracts</TermTooltip></h2>
              {data.hotels.filter((h) => !h.isCrewOnlyBlock).map((h) => (
                <div key={h._id} className="p-3 rounded-xl border border-[#C9A24B]/30 space-y-1">
                  <div className="flex justify-between font-bold text-sm">
                    <span>{h.hotelName} ({h.airportIata})</span>
                    <span>{h.roomsBooked} / {h.guaranteedRoomLimit} Rooms</span>
                  </div>
                  <div>Our Price: <strong className="text-[#2D6A4F]">{formatINR(h.ourRatePerNightINR)}</strong> vs Real Website: <strong>{formatINR(h.realWebsitePriceINR)}</strong> · Release: {h.releaseHoursBefore}h</div>
                  <div>Backup Hotel: <strong>{h.backupHotelName}</strong></div>
                  <div className="text-[#C9A24B] font-semibold">ML Renewal Suggest: {h.mlSuggestedLimit} rooms — {h.mlAdjustmentReason}</div>
                </div>
              ))}
            </div>

            <div className="space-y-5">
              <div className="bh-card p-5 space-y-3 text-xs">
                <h2 className="font-heading text-xl font-bold flex items-center gap-2"><Bus className="w-5 h-5 text-[#C9A24B]" /> Door-to-Door Shared Feeder Buses (10–15 Pax Threshold)</h2>
                {data.sharedBuses.map((sb, i) => (
                  <div key={i} className="p-3 rounded-xl bg-black/5 dark:bg-white/5 flex items-center justify-between">
                    <div>
                      <div className="font-bold">{sb.originCity} → {sb.hubIata} Hub ({sb.travelDate})</div>
                      <div>Bus Seat: {formatINR(sb.pricePerSeatINR)} · Status: <strong>{sb.status}</strong></div>
                    </div>
                    <div className="font-mono-code font-bold text-sm">{sb.bookedPassengers}/{sb.minThreshold} min</div>
                  </div>
                ))}
              </div>

              <div className="bh-card p-5 space-y-3 text-xs">
                <h2 className="font-heading text-xl font-bold">OTA Partner Channel (Consent-Gated Recovery)</h2>
                {data.partners.map((p) => (
                  <div key={p.partnerName} className="p-3 rounded-xl border border-[#C9A24B]/30 flex justify-between items-center">
                    <div>
                      <div className="font-bold text-sm">{p.partnerName}</div>
                      <div>Commission: {p.commissionPct}% · Conversion: {p.conversionRatePct}% · Consented Pool: {p.consentedUserPoolCount.toLocaleString()}</div>
                    </div>
                    <div className="text-right font-mono-code font-bold">{formatINR(p.revenueGeneratedINR, true)}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
