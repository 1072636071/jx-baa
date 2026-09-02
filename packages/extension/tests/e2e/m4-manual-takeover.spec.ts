import type { Page } from "@playwright/test";
import { FIXTURE_URL, type TestWorld, expect, test } from "./fixtures";

interface SnapElement {
  id: string;
  role: string;
  name: string;
}

interface SnapshotPayload {
  tabId: number;
  url: string;
  mode: string;
  tree: string;
  elements: SnapElement[];
}

function elementIdByName(elements: SnapElement[], name: string): string {
  const hit = elements.find((e) => e.name === name);
  if (!hit) throw new Error(`no element named "${name}" in snapshot:\n${JSON.stringify(elements, null, 2)}`);
  return hit.id;
}

/**
 * Dispatch a click on a banner button. The fixture tab is also under the
 * extension's chrome.debugger session, so a Playwright physical click conflicts
 * with that debugger client and drops the whole context — a synthetic DOM click
 * still reaches the button's handler (that is what a real user click does too).
 */
async function clickBanner(page: Page, selector: string): Promise<void> {
  await page.evaluate((sel: string) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`banner button ${sel} not found`);
    el.click();
  }, selector);
}

/**
 * Attach the kernel to the shared active tab (the one `browser_navigate`
 * targets, same as m1) so the transparency banner appears. NOTE: the permanent
 * opt-out example must stay LAST in this file — Playwright sorts the suite
 * alphabetically (m1 → m3 → m4) into one headless worker, and ✕ would
 * otherwise leak into later specs.
 */
async function openAttachedTab(world: TestWorld): Promise<{ page: Page; incrementId: string }> {
  const nav = await world.driver.callTool("browser_navigate", { url: FIXTURE_URL });
  expect(nav.ok, JSON.stringify(nav)).toBe(true);
  const page = world.popup;

  // Wait for the content script (document_idle) and the snapshot to settle on
  // the fixture before attaching the kernel — same posture as M1's first test.
  let snap: SnapshotPayload | null = null;
  let lastRes: unknown = null;
  for (let i = 0; i < 40 && !snap; i++) {
    const res = await world.driver.callTool("browser_snapshot");
    lastRes = res;
    if (res.ok) {
      const candidate = res.result as SnapshotPayload;
      if (candidate.url.startsWith(FIXTURE_URL) && candidate.elements.length > 0) snap = candidate;
    }
    if (!snap) await new Promise((r) => setTimeout(r, 250));
  }
  if (!snap) throw new Error(`snapshot never settled on the fixture tab; last=${JSON.stringify(lastRes)}`);
  const incrementId = elementIdByName(snap.elements, "Increment");

  // A kernel op is what attaches and, via onStateChange, surfaces the banner.
  const click = await world.driver.callTool("browser_click", { elementId: incrementId });
  expect(click.ok, JSON.stringify(click)).toBe(true);
  return { page, incrementId };
}

/** Clean up dedicated tabs so a permanent opt-out never touches the shared main tab. */
async function closeExtraTabs(world: TestWorld): Promise<void> {
  for (const page of world.context.pages()) {
    if (page === world.popup) continue;
    await page.close().catch(() => {});
  }
}

test.describe.serial("manual takeover (M4) — banner full chain", () => {
  test.afterEach(async ({ world }) => {
    await closeExtraTabs(world);
  });

  test("takeover → WAITING_FOR_HUMAN → resume → works again", async ({ world }) => {
    const { page, incrementId } = await openAttachedTab(world);

    const banner = page.locator('[data-jx-baa="banner"]');
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(banner).toContainText("jx-baa 共驾中");

    // User takes over.
    await clickBanner(page, '[data-jx-baa="takeover"]');
    await expect(page.locator('[data-jx-baa="resume"]')).toBeVisible({ timeout: 10_000 });
    await expect(banner).toContainText("已接管");

    // Kernel ops now answer WAITING_FOR_HUMAN instead of hanging.
    const blocked = await world.driver.callTool("browser_click", { elementId: incrementId });
    expect(blocked.ok).toBe(false);
    expect(blocked.error?.code).toBe("WAITING_FOR_HUMAN");
    expect(blocked.error?.message, "message must be Chinese for the agent").toContain("接管");
    expect(blocked.error?.hint, "hint must guide resume").toContain("恢复共驾");

    // User resumes.
    await clickBanner(page, '[data-jx-baa="resume"]');
    await expect(page.locator('[data-jx-baa="takeover"]')).toBeVisible({ timeout: 10_000 });

    const again = await world.driver.callTool("browser_click", { elementId: incrementId });
    expect(again.ok, JSON.stringify(again.error ?? again)).toBe(true);
  });

  test("takeover → resume → takeover → resume stays repeatable", async ({ world }) => {
    const { page, incrementId } = await openAttachedTab(world);

    for (let round = 0; round < 2; round++) {
      await clickBanner(page, '[data-jx-baa="takeover"]');
      await expect(page.locator('[data-jx-baa="resume"]')).toBeVisible({ timeout: 10_000 });

      const blocked = await world.driver.callTool("browser_click", { elementId: incrementId });
      expect(blocked.error?.code).toBe("WAITING_FOR_HUMAN");

      await clickBanner(page, '[data-jx-baa="resume"]');
      await expect(page.locator('[data-jx-baa="takeover"]')).toBeVisible({ timeout: 10_000 });

      const ok = await world.driver.callTool("browser_click", { elementId: incrementId });
      expect(ok.ok, JSON.stringify(ok.error ?? ok)).toBe(true);
    }
  });

  test("✕ during takeover becomes permanent USER_DETACHED", async ({ world }) => {
    const { page, incrementId } = await openAttachedTab(world);

    // Take over, then choose the permanent ✕.
    await clickBanner(page, '[data-jx-baa="takeover"]');
    await expect(page.locator('[data-jx-baa="resume"]')).toBeVisible({ timeout: 10_000 });
    await clickBanner(page, '[data-jx-baa="opt-out"]');

    // Banner gone (no active/paused session to show); tools answer USER_DETACHED.
    await expect(page.locator('[data-jx-baa="banner"]')).toHaveCount(0, { timeout: 10_000 });
    const detached = await world.driver.callTool("browser_click", { elementId: incrementId });
    expect(detached.error?.code).toBe("USER_DETACHED");
  });
});