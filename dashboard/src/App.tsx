import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Plane,
  Route as RouteIcon,
  Network,
  Users,
  Fuel,
  Tag,
  Ticket,
  Building2,
  Handshake,
  Landmark,
  Radio,
  Scale,
  FileBarChart2,
  Moon,
  Sun,
  Play,
  Pause,
  FastForward,
  Volume2,
  MessageSquareMore,
  HelpCircle,
  SlidersHorizontal,
  LogIn,
  LogOut,
  Bot,
  Power,
  Menu,
  X,
  UserRound,
} from 'lucide-react';
import { API_BASE, apiGet, apiPost } from './api/client.js';
import { BrandLogo } from './components/BrandLogo.js';
import { FormulaDrilldownModal, type DrilldownPayload } from './components/AviationUi.js';
import { PersonalAssistantModal, VoiceBoardroomModal } from './components/VoiceBoardroomModal.js';
import { TutorialModal } from './components/TutorialModal.js';
import { HomeCommandPage } from './pages/HomeCommandPage.js';
import { FleetPage } from './pages/FleetPage.js';
import { RoutesAndHubsPage } from './pages/RoutesAndHubsPage.js';
import { CrewAndFuelPage } from './pages/CrewAndFuelPage.js';
import { CommercialPages } from './pages/CommercialPages.js';
import { FinanceAndLegalPages } from './pages/FinanceAndLegalPages.js';
import { OperationsAndReportsPages } from './pages/OperationsAndReportsPages.js';
import { MdProfilePage } from './pages/MdProfilePage.js';
import type { AirportTrackingItem, RouteTrackingItem, TrackedFlight } from './components/FlightTracking.js';

type AppNetworkData = {
  airports: AirportTrackingItem[];
  routes: RouteTrackingItem[];
  flights: TrackedFlight[];
};

type NavId =
  | 'HOME'
  | 'FLEET'
  | 'ROUTES'
  | 'HUBS'
  | 'CREW'
  | 'FUEL'
  | 'PRICING'
  | 'BOOKINGS'
  | 'CORPORATE'
  | 'HOTELS_PARTNERS'
  | 'FINANCE'
  | 'MD_PROFILE'
  | 'OPERATIONS'
  | 'LEGAL'
  | 'REPORTS';

const NAV_GROUPS: Array<{
  heading: string;
  items: Array<{ id: NavId; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    heading: 'Executive Overview',
    items: [
      { id: 'HOME', label: 'Command Home', icon: LayoutDashboard },
      { id: 'OPERATIONS', label: 'Operations & Safety', icon: Radio },
      { id: 'MD_PROFILE', label: 'MD Profile & Founder Ledger', icon: UserRound },
    ],
  },
  {
    heading: 'Flight & Network',
    items: [
      { id: 'FLEET', label: 'Fleet Acquisition', icon: Plane },
      { id: 'ROUTES', label: 'Routes & Schedule', icon: RouteIcon },
      { id: 'HUBS', label: 'Hub Bank Scorer', icon: Network },
      { id: 'CREW', label: 'Crew & FDTL', icon: Users },
      { id: 'FUEL', label: 'Fuel & Tankering', icon: Fuel },
    ],
  },
  {
    heading: 'Commercial & Growth',
    items: [
      { id: 'PRICING', label: 'Pricing & ML Lab', icon: Tag },
      { id: 'BOOKINGS', label: 'Web Bookings Sync', icon: Ticket },
      { id: 'CORPORATE', label: 'Corporate Desk', icon: Building2 },
      { id: 'HOTELS_PARTNERS', label: 'Hotels & Partners', icon: Handshake },
    ],
  },
  {
    heading: 'Governance & AI',
    items: [
      { id: 'FINANCE', label: 'Finance & Management Reports', icon: Landmark },
      { id: 'LEGAL', label: 'DGCA & Legal Engine', icon: Scale },
      { id: 'REPORTS', label: 'Reports & 30 AI Team', icon: FileBarChart2 },
    ],
  },
];

export default function App() {
  const [loggedIn, setLoggedIn] = useState<boolean>(() => Boolean(localStorage.getItem('bh_md_token')));
  const [loginEmail, setLoginEmail] = useState(import.meta.env.DEV ? 'md@bharatairlines.in' : '');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState('');

  const [activeNav, setActiveNav] = useState<NavId>('HOME');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => localStorage.getItem('bh_theme') === 'dark');
  const [wallClockNow, setWallClockNow] = useState(() => new Date());
  const [simpleMode, setSimpleMode] = useState<boolean>(false);
  const [overview, setOverview] = useState<React.ComponentProps<typeof HomeCommandPage>['overview']>(null);
  const [networkData, setNetworkData] = useState<AppNetworkData>({
    airports: [],
    routes: [],
    flights: [],
  });
  const [agents, setAgents] = useState<Array<{
    agentId: string;
    name: string;
    roleTitle: string;
    tier: string;
    voiceProfile: {
      pitch: number;
      rate: number;
      gender?: 'M' | 'F';
      lang?: string;
      voiceSlot?: number;
      personaTone?: string;
    };
  }>>([]);
  const [drilldown, setDrilldown] = useState<DrilldownPayload | null>(null);
  const [paOpen, setPaOpen] = useState(false);
  const [boardroomOpen, setBoardroomOpen] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [liveToast, setLiveToast] = useState('');
  const [autopilotBusy, setAutopilotBusy] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('bh_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    const timer = window.setInterval(() => setWallClockNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const refreshAll = async () => {
    try {
      const [ov, net, ops, ag] = await Promise.all([
        apiGet<NonNullable<typeof overview>>('/sim/overview'),
        apiGet<{ airports: AirportTrackingItem[]; routes: RouteTrackingItem[] }>('/routes'),
        apiGet<{ flights: TrackedFlight[] }>('/operations/control-room'),
        apiGet<{ agents: typeof agents }>('/agents'),
      ]);
      setOverview(ov);
      setNetworkData({ airports: net.airports, routes: net.routes, flights: ops.flights });
      setAgents(ag.agents);
    } catch {
      // Backend might be initializing
    }
  };

  useEffect(() => {
    if (!loggedIn) return;
    const kickoffAutopilot = async () => {
      try {
        const result = await apiPost<{ enabled: boolean; actionsExecuted: number; highlights: string[] }>(
          '/sim/autopilot/run',
          {}
        );
        if (result.highlights.length > 0) {
          setLiveToast(`Autopilot: ${result.highlights.join(' ')}`);
          setTimeout(() => setLiveToast(''), 9000);
        }
      } catch (error) {
        setLiveToast(`Autopilot could not complete its startup check: ${(error as Error).message}`);
      } finally {
        await refreshAll();
      }
    };
    void kickoffAutopilot();
    const es = new EventSource(`${API_BASE}/sim/stream`);
    es.addEventListener('booking.created', (e) => {
      const parsed = JSON.parse((e as MessageEvent).data) as { payload: { pnr: string; flightNumber: string; source: string } };
      setLiveToast(`Live Booking Sync: ${parsed.payload.pnr} on ${parsed.payload.flightNumber} (${parsed.payload.source})`);
      setTimeout(() => setLiveToast(''), 6000);
      void refreshAll();
    });
    es.addEventListener('agent.activity', (e) => {
      try {
        const parsed = JSON.parse((e as MessageEvent).data) as { payload?: { message?: string } };
        if (parsed.payload?.message) {
          setLiveToast(`AI Team Activity: ${parsed.payload.message}`);
          setTimeout(() => setLiveToast(''), 6500);
        }
      } catch {
        // ignore parse issues
      }
      void refreshAll();
    });
    es.addEventListener('sim.tick', () => {
      void refreshAll();
    });
    const poll = setInterval(() => {
      void refreshAll();
    }, 12000);
    return () => {
      es.close();
      clearInterval(poll);
    };
  }, [loggedIn]);

  const handleMdLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    try {
      const res = await apiPost<{ token: string }>('/auth/md/login', { email: loginEmail, password: loginPassword });
      localStorage.setItem('bh_md_token', res.token);
      setLoggedIn(true);
      if (!localStorage.getItem('bh_tutorial_seen')) {
        localStorage.setItem('bh_tutorial_seen', '1');
        setTutorialOpen(true);
      }
    } catch (err) {
      setLoginError((err as Error).message);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('bh_md_token');
    setLoggedIn(false);
  };

  const controlClock = async (payload: { speedMode?: string; advanceMinutes?: number }) => {
    await apiPost('/sim/control', payload);
    await refreshAll();
  };

  const toggleAutopilot = async () => {
    const enabled = !overview?.simState.autopilotEnabled;
    setAutopilotBusy(true);
    try {
      await apiPost('/sim/settings', { autopilotEnabled: enabled }, 'PATCH');
      if (enabled) {
        const result = await apiPost<{ highlights: string[] }>('/sim/autopilot/run', {});
        if (result.highlights.length > 0) setLiveToast(`Autopilot: ${result.highlights.join(' ')}`);
      } else {
        setLiveToast('Autopilot paused. Existing flights continue; no new autonomous funding, hiring, or deployment actions will start.');
      }
      await refreshAll();
    } catch (error) {
      setLiveToast(`Unable to change autopilot mode: ${(error as Error).message}`);
    } finally {
      setAutopilotBusy(false);
    }
  };

  const runAutopilotNow = async () => {
    setAutopilotBusy(true);
    try {
      const result = await apiPost<{ enabled: boolean; highlights: string[] }>('/sim/autopilot/run', {});
      setLiveToast(result.highlights.join(' ') || (result.enabled ? 'Autopilot check complete; no new action was required.' : 'Autopilot is paused.'));
      await refreshAll();
    } catch (error) {
      setLiveToast(`Autopilot could not complete its run: ${(error as Error).message}`);
    } finally {
      setAutopilotBusy(false);
    }
  };

  if (!loggedIn) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#47143D] text-[#F8F3E8]">
      <form onSubmit={handleMdLogin} className="bg-[#FFFDF8] text-[#2B0B24] border border-[#C9A24B] rounded-3xl shadow-2xl max-w-md w-full p-8 space-y-5 text-center">
          <div className="flex justify-center">
            <BrandLogo variant="on-purple" />
          </div>
          <div>
            <div className="text-xs uppercase tracking-widest text-[#C9A24B] font-bold">Airline Research Workbench</div>
            <h1 className="font-heading text-4xl font-bold mt-1 text-[#47143D]">Bharat Airlines Command Center</h1>
            <p className="text-xs opacity-75 mt-1">Sign in as Managing Director &amp; CEO</p>
          </div>
          {loginError && <div className="p-2.5 rounded-xl bg-[#8F2438]/15 text-[#8F2438] text-xs font-semibold">{loginError}</div>}
          <div className="space-y-3 text-left text-xs">
            <label className="block font-semibold">
              MD Email
              <input value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} className="w-full mt-1 p-2.5 rounded-xl border border-[#C9A24B]/55 bg-white" />
            </label>
            <label className="block font-semibold">
              Password
              <input type="password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} className="w-full mt-1 p-2.5 rounded-xl border border-[#C9A24B]/55 bg-white" />
            </label>
          </div>
          <button type="submit" className="w-full bh-btn-primary py-3 text-sm font-bold inline-flex items-center justify-center gap-2">
            <LogIn className="w-4 h-4 text-[#C9A24B]" /> Enter Command Center
          </button>
          <p className="text-[11px] opacity-70">Use the Managing Director credentials provisioned for this environment. Development credentials are not valid for production.</p>
        </form>
      </div>
    );
  }

  const simTimeDisplay = overview?.simState?.simTime
    ? new Date(overview.simState.simTime).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })
    : 'Initializing...';
  const wallClockDisplay = wallClockNow.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'Asia/Kolkata',
  });

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[var(--bh-bg)] text-[var(--bh-text)]">
      {/* Left Navigation Sidebar (Grouped Executive Sections) */}
      <aside className="lg:w-72 shrink-0 bg-[#47143D] text-[#F8F3E8] border-b lg:border-b-0 lg:border-r border-[#C9A24B]/35 flex flex-col">
        <div className="p-4 border-b border-[#C9A24B]/25 flex items-center justify-between lg:justify-center">
          <BrandLogo variant="on-purple" compact />
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="lg:hidden p-2 rounded-xl border border-[#C9A24B]/45 text-[#F6E2A8]"
            aria-label="Toggle Menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        <nav className={`${mobileMenuOpen ? 'flex' : 'hidden'} lg:flex flex-col p-3 gap-4 flex-1 overflow-y-auto`}>
          {NAV_GROUPS.map((group) => (
            <div key={group.heading} className="space-y-1">
              <div className="px-3 text-[10px] font-bold uppercase tracking-widest text-[#C9A24B]/90">
                {group.heading}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeNav === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveNav(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold transition ${
                      active
                        ? 'bg-[#C9A24B] text-[#2B0B24] shadow-md'
                        : 'text-[#F8F3E8]/85 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="hidden lg:block p-3 border-t border-[#C9A24B]/25 space-y-2 text-[11px]">
          <div className="p-3 rounded-xl bg-[#1A0616] border border-[#C9A24B]/35">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-[#F6E2A8]"><Bot className="w-4 h-4" /> AI Operations</span>
              <span className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${overview?.simState?.autopilotEnabled ? 'bg-[#2D6A4F]/30 text-[#75D3A4]' : 'bg-white/10 text-white/65'}`}>
                {overview?.simState?.autopilotEnabled ? 'AUTO' : 'PAUSED'}
              </span>
            </div>
            <p className="mt-1.5 text-[10px] leading-relaxed text-white/65">Simulated capital, fleet, crew and route plans run within cash and aviation safety limits.</p>
            <button onClick={toggleAutopilot} disabled={autopilotBusy} className="mt-2 inline-flex items-center gap-1.5 font-semibold text-[#F6E2A8] hover:text-white disabled:opacity-50">
              <Power className="w-3.5 h-3.5" /> {overview?.simState?.autopilotEnabled ? 'Pause Autopilot' : 'Resume Autopilot'}
            </button>
          </div>
          <div className="p-2.5 rounded-xl bg-black/25 border border-[#C9A24B]/30 space-y-1">
            <div className="flex items-center justify-between font-bold text-[#F6E2A8]">
              <span>● Live War Room</span>
              <span className="text-[#58B987]">SSE Sync</span>
            </div>
            <div className="opacity-80">Hubs: {overview?.simState?.activeHubs?.join(' · ') ?? 'DEL · BOM · BLR'}</div>
          </div>
          <button
            onClick={handleLogout}
            className="w-full py-2 rounded-xl border border-[#C9A24B]/40 text-[#F8F3E8]/90 hover:bg-white/10 font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5 text-[#C9A24B]" /> Sign Out MD Session
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Sticky Frosted Executive Top Bar */}
        <header className="sticky top-0 z-30 backdrop-blur-md bg-[#FFFDF8]/95 dark:bg-[#280B22]/95 border-b border-[#C9A24B]/35 px-4 lg:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-3 py-1.5 rounded-xl bg-[var(--bh-surface-muted)] text-[var(--bh-text)] border border-[var(--bh-border)] font-mono-code font-semibold">
              IST NOW: {wallClockDisplay}
            </span>
            <span className="px-3 py-1.5 rounded-xl bg-[#47143D] dark:bg-[#752A67] text-[#F6E2A8] border border-[#C9A24B]/60 font-mono-code font-bold shadow-xs">
              SIM: {simTimeDisplay} IST
            </span>
            <div className="inline-flex items-center gap-1 p-1 rounded-xl border border-[#C9A24B]/45 bg-black/[0.03] dark:bg-white/[0.04]">
              <button
                onClick={() => void controlClock({ speedMode: overview?.simState?.speedMode === 'PAUSED' ? 'REALTIME' : 'PAUSED' })}
                className="px-2.5 py-1 rounded-lg hover:bg-[#C9A24B]/20 inline-flex items-center gap-1 font-semibold"
                title="Pause or Resume real-time clock"
              >
                {overview?.simState?.speedMode === 'PAUSED' ? <Play className="w-3.5 h-3.5 text-[#2D6A4F]" /> : <Pause className="w-3.5 h-3.5 text-[#C9A24B]" />}
                <span>{overview?.simState?.speedMode === 'PAUSED' ? 'Play' : 'Pause'}</span>
              </button>
              <button onClick={() => void controlClock({ advanceMinutes: 60 })} className="px-2 py-1 rounded-lg hover:bg-[#C9A24B]/20 font-mono-code">+1h</button>
              <button onClick={() => void controlClock({ advanceMinutes: 1440 })} className="px-2 py-1 rounded-lg hover:bg-[#C9A24B]/20 font-mono-code">+1d</button>
              <button onClick={() => void controlClock({ advanceMinutes: 10080 })} className="px-2 py-1 rounded-lg hover:bg-[#C9A24B]/20 font-mono-code">+1w</button>
              <button onClick={() => void controlClock({ advanceMinutes: 43200 })} className="px-2 py-1 rounded-lg hover:bg-[#C9A24B]/20 font-mono-code inline-flex items-center gap-0.5 font-semibold text-[#C9A24B]">
                <FastForward className="w-3 h-3" /> +1m
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={toggleAutopilot}
              disabled={autopilotBusy}
              className={`px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 ${
                overview?.simState.autopilotEnabled
                  ? 'bg-[#2D6A4F]/10 border-[#2D6A4F]/35 text-[#2D6A4F] dark:text-[#75D3A4]'
                  : 'bg-black/5 border-[var(--bh-border)] text-[var(--bh-text-secondary)]'
              }`}
              title="Pause or resume the autonomous airline operating workflow"
            >
              <Bot className="w-4 h-4" /> Autopilot {overview?.simState.autopilotEnabled ? 'ON' : 'OFF'}
            </button>
            <button
              onClick={runAutopilotNow}
              disabled={autopilotBusy || !overview?.simState.autopilotEnabled}
              className="px-3 py-2 rounded-xl border border-[#C9A24B]/50 bg-[#C9A24B]/10 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
              title="Run one autonomous startup and operations check now"
            >
              <Play className="w-3.5 h-3.5" /> Run Autopilot
            </button>
            <button onClick={() => setPaOpen(true)} className="bh-btn-primary px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5 text-[#C9A24B]" /> Listen Briefing
            </button>
            <button onClick={() => setBoardroomOpen(true)} className="bh-btn-outline px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-1.5">
              <MessageSquareMore className="w-3.5 h-3.5 text-[#C9A24B]" /> Start Meeting
            </button>
            <button
              onClick={() => setSimpleMode((s) => !s)}
              className="px-3 py-2 rounded-xl border border-[#C9A24B]/40 text-xs font-semibold inline-flex items-center gap-1"
              title="Toggle Simple vs Detailed view"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#C9A24B]" /> {simpleMode ? 'Simple' : 'Detailed'}
            </button>
            <button
              onClick={() => setDarkMode((d) => !d)}
              className="p-2 rounded-xl border border-[#C9A24B]/40"
              title="Switch Light Ivory / Dark Royal Purple Theme"
            >
              {darkMode ? <Sun className="w-4 h-4 text-[#C9A24B]" /> : <Moon className="w-4 h-4 text-[#47143D]" />}
            </button>
            <button onClick={() => setTutorialOpen(true)} className="p-2 rounded-xl border border-[#C9A24B]/40" title="MD Tutorial">
              <HelpCircle className="w-4 h-4" />
            </button>
          </div>
        </header>

        <aside aria-label="Research data boundary" className="mx-4 lg:mx-6 mt-4 rounded-xl border border-[#C9A24B]/50 bg-[#C9A24B]/10 px-4 py-3 text-xs leading-relaxed text-[var(--bh-text)]">
          <strong className="mr-1">Research / scenario environment:</strong>
          this deployment uses generated records and internal estimates. It does not place aircraft orders, move money, sell passenger tickets, employ crew, dispatch flights, or certify maintenance.
        </aside>

        {liveToast && (
          <div className="mx-6 mt-4 p-3.5 rounded-xl bg-[#47143D] text-[#F8F3E8] border border-[#C9A24B] text-xs font-semibold shadow-lg">
            ✈ {liveToast}
          </div>
        )}

        <main className="p-4 lg:p-6 flex-1 max-w-[1600px] w-full mx-auto">
          {activeNav === 'HOME' && (
            <HomeCommandPage
              overview={overview}
              networkData={networkData}
              simpleMode={simpleMode}
              darkMode={darkMode}
              onDrilldown={setDrilldown}
              onRefresh={() => void refreshAll()}
              onOpenBoardroom={() => setBoardroomOpen(true)}
              onNavigate={(nav) => setActiveNav(nav)}
            />
          )}
          {activeNav === 'FLEET' && (
            <FleetPage
              onRefreshGlobal={() => void refreshAll()}
              simpleMode={simpleMode}
              onGoFinance={() => setActiveNav('FINANCE')}
              flights={networkData.flights}
              simClock={overview?.simState}
            />
          )}
          {(activeNav === 'ROUTES' || activeNav === 'HUBS') && (
            <RoutesAndHubsPage initialTab={activeNav} onRefreshGlobal={() => void refreshAll()} simClock={overview?.simState} />
          )}
          {(activeNav === 'CREW' || activeNav === 'FUEL') && (
            <CrewAndFuelPage initialSection={activeNav} onRefreshGlobal={() => void refreshAll()} />
          )}
          {(activeNav === 'PRICING' || activeNav === 'BOOKINGS' || activeNav === 'CORPORATE' || activeNav === 'HOTELS_PARTNERS') && (
            <CommercialPages activeSection={activeNav} />
          )}
          {(activeNav === 'FINANCE' || activeNav === 'LEGAL') && (
            <FinanceAndLegalPages activeSection={activeNav} onRefreshGlobal={() => void refreshAll()} onDrilldown={setDrilldown} />
          )}
          {activeNav === 'MD_PROFILE' && <MdProfilePage onRefreshGlobal={() => void refreshAll()} />}
          {(activeNav === 'OPERATIONS' || activeNav === 'REPORTS') && (
            <OperationsAndReportsPages
              activeSection={activeNav}
              onRefreshGlobal={() => void refreshAll()}
              flights={networkData.flights}
              simClock={overview?.simState}
            />
          )}
        </main>
      </div>

      <FormulaDrilldownModal payload={drilldown} onClose={() => setDrilldown(null)} />
      <PersonalAssistantModal
        open={paOpen}
        onClose={() => setPaOpen(false)}
        onNavigate={(page) => setActiveNav(page)}
      />
      <VoiceBoardroomModal
        open={boardroomOpen}
        onClose={() => setBoardroomOpen(false)}
        agents={agents}
        onActionExecuted={() => void refreshAll()}
      />
      <TutorialModal open={tutorialOpen} onClose={() => setTutorialOpen(false)} />
    </div>
  );
}
