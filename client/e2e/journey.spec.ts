import { expect, test } from "@playwright/test";
import { loginAsSeededParticipant } from "./test-helpers";

test("team standings show every team on the route", async ({ page }) => {
  await loginAsSeededParticipant(page);
  await page.goto("/teams");
  const journey = page.getByRole("region", { name: "Walk the Camino de Santiago" });
  await expect(journey).toBeVisible();
  await expect(journey.getByRole("listitem")).toHaveCount(3);
  await expect(journey.getByText(/Next stop|has reached/)).toBeVisible();
});
