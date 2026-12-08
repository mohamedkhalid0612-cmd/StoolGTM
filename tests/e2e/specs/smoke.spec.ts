import { expect, test } from "@playwright/test";

/**
 * Tooling smoke test (CR-012, test-tooling PR): the end-to-end setup works at every width and, in mock mode, the server is
 * the sample-data build (nothing reaches real services). The full suite (crawler, accessibility, layout) is WS-QA's.
 */
/**
 * Known today, not hidden: the app has no icon yet (the logo is still missing, AS-04), so the browser's own request for
 * /favicon.ico gets a 404 on every page. It must be gone before AC70 (the acceptance suite does not ignore it).
 */
const KNOWN_TODAY = new Set(["/favicon.ico"]);

test.describe("smoke", () => {
  test("the landing page loads without errors", async ({ page }) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      const source = m.location().url ? new URL(m.location().url).pathname : "";
      if (!KNOWN_TODAY.has(source)) problems.push(`console error: ${m.text()} ${source}`.trim());
    });
    page.on("response", (r) => {
      if (r.status() >= 400 && !KNOWN_TODAY.has(new URL(r.url()).pathname)) problems.push(`${r.status()} ${new URL(r.url()).pathname}`);
    });
    await page.goto("/");
    await expect(page).toHaveTitle(/StoolGTM/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test("mock mode answers the API in the browser with sample data", async ({ page }) => {
    test.skip(process.env.E2E_MODE === "real", "mock mode only");
    await page.goto("/dashboard");
    await page.waitForFunction(() => (window as unknown as { __stoolgtmMockInstalled?: boolean }).__stoolgtmMockInstalled === true);
    const me = await page.evaluate(async () => (await fetch("/api/me")).json());
    expect(me.org.name).toBe("Northwind Agency (sample)");
  });

  test("sample data from ?mock-seed is there for the page's first request", async ({ page }) => {
    test.skip(process.env.E2E_MODE === "real", "mock mode only");
    await page.goto("/companies?mock-seed=m2");
    await expect(page.getByText("Brightfield Foods").first()).toBeVisible();
  });

  test("a signed-out sample session is sent to sign in", async ({ page }) => {
    test.skip(process.env.E2E_MODE === "real", "mock mode only");
    // The sample session lives in sessionStorage (lib/ui/mocks/state.ts); it is read before the page renders.
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("stoolgtm.mock.v1")) sessionStorage.setItem("stoolgtm.mock.v1", JSON.stringify({ signedIn: false }));
    });
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/sign-in/);
  });

  test("signing out stays signed out after the next page load", async ({ page }, testInfo) => {
    test.skip(process.env.E2E_MODE === "real", "mock mode only");
    test.skip(testInfo.project.name !== "w1280", "one width is enough: this checks the sample session, not the layout");
    await page.goto("/dashboard");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/sign-in/);
  });
});
