import { expect, test } from "@playwright/test";

import { PRODUCT_NAME } from "../../src/config/product";

test("the start page shows the product name and both processes healthy", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveTitle(PRODUCT_NAME);
  await expect(page.getByRole("heading", { name: PRODUCT_NAME })).toBeVisible();
  await expect(page.getByText("Web and database: healthy")).toBeVisible();
  await expect(page.getByText("Collaboration: healthy")).toBeVisible();
});

test("health endpoints expose only status", async ({ request }) => {
  const web = await request.get("/api/health");
  expect(await web.json()).toEqual({ status: "ok", database: "connected" });

  const collaboration = await request.get("http://127.0.0.1:3101/health");
  expect(await collaboration.json()).toEqual({ status: "ok" });
});
