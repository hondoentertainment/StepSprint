import type { Challenge } from "./types";

export type Stop = { name: string; km: number };
export type Route = { id: "westHighlandWay" | "caminoFrances" | "viaFrancigena"; start: string; stops: Stop[] };

/** Typical walking stride: about 77 cm a step. */
export const STEPS_PER_KM = 1300;
/** What a route is matched to: a team that walks this much each every day finishes near the end. */
const TARGET_DAILY_STEPS = 8000;
const DAY_MS = 86_400_000;

/**
 * Real walking routes with approximate distances from the start.
 * Sources: westhighlandway.org/the-route and the stage tables on followthecamino.com.
 */
export const ROUTES: Route[] = [
  {
    id: "westHighlandWay",
    start: "Milngavie",
    stops: [
      { name: "Drymen", km: 19 },
      { name: "Rowardennan", km: 43 },
      { name: "Inverarnan", km: 66 },
      { name: "Tyndrum", km: 85 },
      { name: "Inveroran", km: 100 },
      { name: "Kingshouse", km: 116 },
      { name: "Kinlochleven", km: 130 },
      { name: "Fort William", km: 154 },
    ],
  },
  {
    id: "caminoFrances",
    start: "Saint-Jean-Pied-de-Port",
    stops: [
      { name: "Pamplona", km: 67 },
      { name: "Logroño", km: 162 },
      { name: "Burgos", km: 283 },
      { name: "Sahagún", km: 406 },
      { name: "León", km: 462 },
      { name: "Ponferrada", km: 566 },
      { name: "Sarria", km: 658 },
      { name: "Santiago de Compostela", km: 771 },
    ],
  },
  {
    id: "viaFrancigena",
    start: "Canterbury",
    stops: [
      { name: "Arras", km: 270 },
      { name: "Reims", km: 473 },
      { name: "Besançon", km: 816 },
      { name: "Lausanne", km: 936 },
      { name: "Vercelli", km: 1232 },
      { name: "Piacenza", km: 1380 },
      { name: "Lucca", km: 1604 },
      { name: "Siena", km: 1735 },
      { name: "Viterbo", km: 1908 },
      { name: "Rome", km: 2018 },
    ],
  },
];

/** Days between two calendar dates ("2026-06-01" or an ISO timestamp at midnight UTC). */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / DAY_MS);
}

export function routeLength(route: Route): number {
  return route.stops[route.stops.length - 1].km;
}

/** The route whose length best fits the team size and the length of the challenge. */
export function routeFor(challenge: Pick<Challenge, "startDate" | "endDate" | "teamSize">): Route {
  const days = daysBetween(challenge.startDate, challenge.endDate) + 1;
  const expected = (Math.max(1, challenge.teamSize) * Math.max(1, days) * TARGET_DAILY_STEPS) / STEPS_PER_KM;
  const misfit = (route: Route) => Math.abs(Math.log(routeLength(route) / expected));
  return ROUTES.reduce((best, route) => (misfit(route) < misfit(best) ? route : best));
}

export type Progress = {
  /** Distance walked, capped at the end of the route. */
  km: number;
  percent: number;
  /** Last place reached. */
  at: string;
  next: Stop | null;
  stepsToNext: number;
};

export function progressOn(route: Route, steps: number): Progress {
  const length = routeLength(route);
  const km = Math.min(length, steps / STEPS_PER_KM);
  const next = route.stops.find((stop) => stop.km > km) ?? null;
  const passed = route.stops.filter((stop) => stop.km <= km);
  return {
    km,
    percent: (km / length) * 100,
    at: passed.length ? passed[passed.length - 1].name : route.start,
    next,
    stepsToNext: next ? Math.ceil(next.km * STEPS_PER_KM - steps) : 0,
  };
}

/**
 * The date ("YYYY-MM-DD") a team reaches the end at its average pace so far.
 * Null before the start, without steps, after arriving, or when it is not before the challenge ends.
 */
export function arrivalDate(
  route: Route,
  steps: number,
  challenge: Pick<Challenge, "startDate" | "endDate">,
  today: string
): string | null {
  const elapsed = daysBetween(challenge.startDate, today) + 1;
  const missing = routeLength(route) * STEPS_PER_KM - steps;
  if (elapsed < 1 || steps <= 0 || missing <= 0) return null;
  const arrival = new Date(Date.parse(today) + Math.ceil(missing / (steps / elapsed)) * DAY_MS)
    .toISOString()
    .slice(0, 10);
  return arrival <= challenge.endDate.slice(0, 10) ? arrival : null;
}
