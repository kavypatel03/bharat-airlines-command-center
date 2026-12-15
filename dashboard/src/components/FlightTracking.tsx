import { useEffect, useState, type FC } from 'react';
import { Clock } from 'lucide-react';

export interface SimClock {
  simTime: string;
  speedMode: string;
}

export interface TrackedFlight {
  _id: string;
  flightNumber: string;
  routeCode: string;
  originIata: string;
  destinationIata: string;
  aircraftId: string;
  aircraftRegistration: string;
  aircraftModel: string;
  scheduledDeparture: string;
  scheduledArrival: string;
  estimatedDeparture: string;
  estimatedArrival: string;
  status: string;
  delayMinutes: number;
  delayReason?: string;
  progressPct: number;
  currentLat?: number;
  currentLon?: number;
  altitudeFt?: number;
  turnaround?: {
    gate: string;
    totalMinutesElapsed: number;
    targetTurnaroundMin: number;
    steps: Array<{ name: string; status: string }>;
  };
  catering?: {
    catererName: string;
    qualityTier: string;
    mealsOrdered: number;
    celebrationCakesLoaded: number;
  };
}

export interface AirportTrackingItem {
  iata: string;
  city: string;
  lat: number;
  lon: number;
  weatherProfile?: { currentCondition: string; delayRiskPct: number; windKnots?: number };
}

export interface RouteTrackingItem {
  routeCode: string;
  originIata: string;
  destinationIata: string;
  competitors?: Array<{ airline: string; flightNumber: string; departureTimeLocal: string }>;
}

const SIM_SECONDS_PER_WALL_SECOND: Record<string, number> = {
  PAUSED: 0,
  REALTIME: 1,
  HOUR_PER_TICK: 720,
  DAY_PER_TICK: 17_280,
  WEEK_PER_TICK: 120_960,
  MONTH_PER_TICK: 518_400,
};

export function useSimulatedNow(clock?: SimClock): Date {
  const [now, setNow] = useState(() => new Date(clock?.simTime ?? Date.now()));

  useEffect(() => {
    const baseSimTime = new Date(clock?.simTime ?? Date.now()).getTime();
    const baseWallTime = Date.now();
    const rate = SIM_SECONDS_PER_WALL_SECOND[clock?.speedMode ?? 'REALTIME'] ?? 1;
    setNow(new Date(baseSimTime));
    if (rate === 0) return;

    const timer = window.setInterval(() => {
      setNow(new Date(baseSimTime + (Date.now() - baseWallTime) * rate));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [clock?.simTime, clock?.speedMode]);

  return now;
}

function formatCountdown(milliseconds: number): string {
  const totalSeconds = Math.ceil(Math.max(0, milliseconds) / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export const FlightCountdown: FC<{
  flight: TrackedFlight;
  simNow: Date;
  compact?: boolean;
}> = ({ flight, simNow, compact = false }) => {
  const isAirborne = ['DEPARTED', 'IN_AIR', 'DIVERTED'].includes(flight.status);
  const isPreDeparture = ['SCHEDULED', 'BOARDING', 'DELAYED'].includes(flight.status);
  if (flight.status === 'LANDED' || flight.status === 'CANCELLED') {
    return <span className="font-semibold">{flight.status === 'LANDED' ? 'Landed' : 'Cancelled'}</span>;
  }
  if (!isAirborne && !isPreDeparture) return <span>{flight.status.replace(/_/g, ' ')}</span>;

  const eventTime = new Date(isAirborne ? flight.estimatedArrival : flight.estimatedDeparture);
  const timeRemaining = eventTime.getTime() - simNow.getTime();
  const label = isAirborne ? 'Landing' : 'Take-off';
  const countdown = timeRemaining <= 0 ? `${label} due` : `${label} in ${formatCountdown(timeRemaining)}`;
  const localTime = eventTime.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });

  return (
    <span className={`inline-flex items-center gap-1.5 ${compact ? 'text-[10px]' : 'text-xs'}`}>
      <Clock className="h-3 w-3 shrink-0 text-[#C9A24B]" />
      <span className="font-semibold tabular-nums">{countdown}</span>
      <span className="opacity-65">{localTime} IST</span>
    </span>
  );
};
