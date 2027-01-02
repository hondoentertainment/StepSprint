import { describe, expect, it } from "vitest";
import { arrivalDate, progressOn, ROUTES, routeFor, routeLength, STEPS_PER_KM } from "./journey";

const june = { startDate: "2026-06-01T00:00:00.000Z", endDate: "2026-06-30T00:00:00.000Z" };
const camino = ROUTES[1];

describe("team journey", () => {
  it("fits the route to the team and the challenge", () => {
    expect(routeFor({ ...june, teamSize: 1 }).id).toBe("westHighlandWay");
    expect(routeFor({ ...june, teamSize: 4 }).id).toBe("caminoFrances");
    expect(routeFor({ ...june, teamSize: 12 }).id).toBe("viaFrancigena");
    expect(routeFor({ startDate: june.startDate, endDate: "2026-06-07", teamSize: 4 }).id).toBe("westHighlandWay");
  });

  it("keeps stops in order", () => {
    for (const { stops } of ROUTES) {
      expect(stops.map((stop) => stop.km)).toEqual(stops.map((stop) => stop.km).sort((a, b) => a - b));
    }
  });

  it("finds the last stop and the steps to the next", () => {
    expect(progressOn(camino, 0)).toMatchObject({ km: 0, percent: 0, at: "Saint-Jean-Pied-de-Port" });
    expect(progressOn(camino, 67 * STEPS_PER_KM)).toMatchObject({
      at: "Pamplona",
      next: { name: "Logroño" },
      stepsToNext: 95 * STEPS_PER_KM,
    });
    expect(progressOn(camino, 5_000_000)).toMatchObject({
      km: routeLength(camino),
      percent: 100,
      at: "Santiago de Compostela",
      next: null,
      stepsToNext: 0,
    });
  });

  it("predicts arrival only when it falls inside the challenge", () => {
    const total = routeLength(camino) * STEPS_PER_KM;
    expect(arrivalDate(camino, total / 2, june, "2026-06-10")).toBe("2026-06-20");
    expect(arrivalDate(camino, total / 4, june, "2026-06-10")).toBeNull();
    expect(arrivalDate(camino, total, june, "2026-06-10")).toBeNull();
    expect(arrivalDate(camino, 0, june, "2026-06-10")).toBeNull();
    expect(arrivalDate(camino, 100, june, "2026-05-30")).toBeNull();
  });
});
