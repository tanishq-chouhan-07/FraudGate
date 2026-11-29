import { test, expect } from "@playwright/test";

test("marketing and demo store smoke check", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("FraudGate")).toBeVisible();

  await page.goto("/pricing");
  await expect(page.getByText("Simple, Self-Hosted Plans")).toBeVisible();

  await page.goto("/docs");
  await expect(page.getByText("5-Minute Quickstart")).toBeVisible();

  await page.goto("/demo");
  await expect(page.getByText("FraudGate Demo Store")).toBeVisible();
});
