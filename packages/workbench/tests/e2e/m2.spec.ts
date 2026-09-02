import { appUrl, expect, seedScreenshot, seedScreenshotInto, test } from "./fixtures";
import type { WorkbenchWorld } from "./fixtures";

/** Server reachable + session index answers; the first (live) session id. */
async function currentSessionId(world: WorkbenchWorld): Promise<string> {
  const res = await fetch(`${world.apiBase}/api/sessions`);
  const body = (await res.json()) as { sessions: { id: string }[] };
  expect(res.ok, "sessions endpoint").toBe(true);
  expect(body.sessions.length).toBeGreaterThan(0);
  const first = body.sessions[0];
  if (!first) throw new Error("server reported no sessions");
  return first.id;
}

async function listAssetNames(world: WorkbenchWorld, sessionId: string): Promise<string[]> {
  const res = await fetch(`${world.apiBase}/api/sessions/${sessionId}/assets`);
  const body = (await res.json()) as { assets: { name: string }[] };
  return (body.assets ?? []).map((a) => a.name);
}

/** Enter the canvas for the fresh screenshot seeded by the caller. */
async function openFreshCanvas(page: import("@playwright/test").Page): Promise<void> {
  await page.goto(appUrl(""));
  await page.locator(".card").first().click(); // session card
  await page.locator(".card").first().click(); // capture card (the seeded PNG)
  await expect(page.locator(".host svg")).toBeVisible();
}

/** Draw a rectangle on the mounted canvas with a pointer drag. */
async function drawRect(page: import("@playwright/test").Page): Promise<void> {
  await page.getByRole("button", { name: "rect" }).click();
  const svg = page.locator(".host svg");
  const box = await svg.boundingBox();
  if (!box) throw new Error("canvas svg has no bounding box");
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.7, { steps: 12 });
  await page.mouse.up();
  await expect(svg.locator("rect")).toHaveCount(1);
}

test.describe.serial("M2 — capture wall + annotation canvas (tickets 02–05)", () => {
  test("ticket 02: session list + capture wall renders a seeded screenshot + health kept", async ({
    world,
    page,
  }) => {
    await seedScreenshot(page, world);
    await page.goto(appUrl(""));

    await expect(page.locator(".card").first()).toBeVisible();
    const sessionId = await currentSessionId(world);

    await page.locator(".card").first().click();
    await expect(page.getByRole("button", { name: "← sessions" })).toBeVisible();
    await expect(page.locator(".card img")).toHaveCount(1);
    expect(await listAssetNames(world, sessionId)).toEqual(["shot.png"]);

    await page.getByRole("button", { name: "health" }).click();
    await expect(page.locator("pre")).toContainText("/api/health");
  });

  test("ticket 02: empty session shows a readable placeholder instead of a blank pane", async ({
    world,
    page,
  }) => {
    await page.goto(appUrl(""));
    await expect(page.locator(".card").first()).toBeVisible();
    const sessionId = await currentSessionId(world);
    await page.locator(".card").first().click();
    await expect(page.locator(".placeholder")).toContainText("no screenshot assets");
    expect(await listAssetNames(world, sessionId)).toEqual([]);
  });

  test("ticket 03: four tools + property bar + undo/redo are usable", async ({ world, page }) => {
    await seedScreenshot(page, world);
    await openFreshCanvas(page);

    await expect(page.getByLabel("color")).toBeVisible();
    await expect(page.getByLabel("width")).toBeVisible();

    for (const tool of ["rect", "ellipse", "arrow", "text"]) {
      await page.getByRole("button", { name: tool }).click();
    }

    await drawRect(page);
    await expect(page.locator(".host svg rect")).toHaveCount(1);
    await page.getByRole("button", { name: "undo" }).click();
    await expect(page.locator(".host svg rect")).toHaveCount(0);
    await page.getByRole("button", { name: "redo" }).click();
    await expect(page.locator(".host svg rect")).toHaveCount(1);
  });

  test("ticket 04: save editable SVG → reopen from the wall → still editable + round-trip versioned", async ({
    world,
    page,
  }) => {
    await seedScreenshot(page, world);
    const sessionId = await currentSessionId(world);
    await openFreshCanvas(page);

    await drawRect(page);
    await page.getByRole("button", { name: "save SVG" }).click();
    await expect(page.locator(".status")).toContainText("saved editable SVG");

    const names = await listAssetNames(world, sessionId);
    expect(names).toContain("shot.annot.svg");

    const svgUrl = `${world.apiBase}/api/assets/${sessionId}/shot.annot.svg`;
    const svgText = await (await fetch(svgUrl)).text();
    expect(svgText).toContain('data-annot-version="1"');

    // Canvas "← back" returns to the sessions list; open the session again
    // and click the editable SVG to reopen it.
    await page.getByRole("button", { name: "← back" }).click();
    await page.locator(".card").first().click();
    await page.getByText("shot.annot.svg").click();
    await expect(page.locator(".host svg")).toBeVisible();
    await expect(page.locator(".host svg rect")).toHaveCount(1);
  });

  test("ticket 05: export writes SVG + PNG assets into the session", async ({ world, page }) => {
    await seedScreenshot(page, world);
    const sessionId = await currentSessionId(world);
    await openFreshCanvas(page);

    await drawRect(page);
    await page.getByRole("button", { name: "export SVG + PNG" }).click();
    await expect(page.locator(".status")).toContainText("exported");

    const names = await listAssetNames(world, sessionId);
    expect(names).toContain("shot.annot.svg");
    expect(names).toContain("shot.annot.png");
  });

  test("B1: save from a historical session writes back to that session, not the live one", async ({
    world,
    page,
  }) => {
    // A historical session id distinct from the live session.
    const hist = "20260101-000000-historical";
    await seedScreenshotInto(page, world, "legacy.png", hist);
    const live = await currentSessionId(world);
    expect(hist).not.toBe(live);

    await page.goto(appUrl(""));
    // Open the historical session card (matched by its directory id), then its
    // screenshot, draw, and save.
    await page.locator(".card", { hasText: hist }).click();
    // The captures nav shows the currently-open session label.
    await expect(page.locator("nav span")).toHaveText(hist);
    await page.locator(".card img").first().click();
    await expect(page.locator(".host svg")).toBeVisible();
    await drawRect(page);
    await page.getByRole("button", { name: "save SVG" }).click();
    await expect(page.locator(".status")).toContainText("saved editable SVG");

    // The editable SVG lands in the historical session, not the live one.
    const histNames = await listAssetNames(world, hist);
    const liveNames = await listAssetNames(world, live);
    expect(histNames).toContain("legacy.annot.svg");
    expect(liveNames).not.toContain("legacy.annot.svg");
  });
});