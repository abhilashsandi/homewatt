import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { NETGUARD_LOG } from "../playwright.config";

let outside: string[];

test.beforeEach(async ({ context }) => {
  outside = [];
  await context.route(
    (url) => !["127.0.0.1", "localhost"].includes(url.hostname) && url.protocol.startsWith("http"),
    (route) => {
      outside.push(route.request().url());
      return route.abort();
    },
  );
});

test.afterEach(() => {
  expect(outside, "browser requests outside localhost").toEqual([]);
  expect(existsSync(NETGUARD_LOG) ? readFileSync(NETGUARD_LOG, "utf8") : "", "server connections outside localhost").toBe("");
});

test("AC-41 the dry run shows a full weekly report, offline", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");

  await expect(page.getByText(/demo data/i)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("EV charger had a big week");
  await expect(page.getByRole("region", { name: "Top consumers" }).getByRole("listitem").first()).toContainText("61.4 kWh");
  await expect(page.getByRole("region", { name: "Unusual use" }).getByRole("row")).toHaveCount(2);
  await expect(page.getByRole("region", { name: "Data quality" })).toContainText("week 2 of 4");

  const suggestion = page.getByRole("region", { name: "Suggested automations" }).getByRole("listitem").last();
  await suggestion.getByRole("button", { name: "Copy YAML" }).click();
  await expect(suggestion.getByText("Copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("entity_id: sensor.demo_aquarium_energy");

  await page.getByRole("button", { name: "Regenerate" }).click();
  await expect(page.getByText(/2 of 10 calls today/)).toBeVisible();
});

test("AC-39 the week can be changed by keyboard, with visible focus, in both themes", async ({ page }) => {
  await page.goto("/");
  const picker = page.getByRole("combobox", { name: "Week" });
  await expect(picker).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(picker).toBeFocused();
  expect(await picker.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");

  await page.keyboard.press("Enter");
  await expect(page.getByRole("option", { name: "Mar 9 – 15, 2026" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { name: "Mar 2 – 8, 2026" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picker).toHaveText(/Mar 2 – 8, 2026/);
  await expect(page.getByRole("region", { name: "Unusual use" })).toContainText(/nothing unusual/i);

  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: "light" });
  const light = await background();
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await background()).not.toBe(light);
});

test("AC-40 the API refuses another origin", async ({ request }) => {
  expect((await request.post("/api/report", { headers: { origin: "http://other.test" }, data: {} })).status()).toBe(403);
});
