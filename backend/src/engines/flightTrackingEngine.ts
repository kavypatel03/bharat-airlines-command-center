import { FlightInstance } from '../models/FlightInstance.js';

const ACTIVE_FLIGHT_STATUSES = ['DEPARTED', 'IN_AIR', 'DIVERTED'] as const;
const UPCOMING_FLIGHT_STATUSES = ['SCHEDULED', 'BOARDING', 'DELAYED'] as const;

export async function listOperationalFlights(simTime: Date) {
  const [activeFlights, upcomingFlights, recentFlights] = await Promise.all([
    FlightInstance.find({ status: { $in: ACTIVE_FLIGHT_STATUSES } })
      .sort({ estimatedArrival: 1 })
      .limit(40)
      .lean(),
    FlightInstance.find({
      status: { $in: UPCOMING_FLIGHT_STATUSES },
      estimatedDeparture: { $gte: simTime },
    })
      .sort({ estimatedDeparture: 1 })
      .limit(60)
      .lean(),
    FlightInstance.find({ status: 'LANDED' })
      .sort({ estimatedArrival: -1 })
      .limit(20)
      .lean(),
  ]);

  return [...activeFlights, ...upcomingFlights, ...recentFlights];
}
