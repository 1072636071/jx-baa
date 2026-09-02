import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { appUrl, expect, seedScreenshotInto, test } from "./fixtures";
import type { WorkbenchWorld } from "./fixtures";
import { DATA_DIR } from "./fixtures";

/** Live session id as the server reports it; seeds a fresh journal on first use. */
async function liveSession(world: WorkbenchWorld): Promise<string> {
  const res = await fetch(`${world.apiBase}/api/sessions`);
  const body = (await res.json()) as { sessions: { id: string }[] };
  return body.sessions[0]?.id ?? "";
}

/** Append raw session-event JSONL lines straight to the live session's journal. */
async function seedEvents(world: WorkbenchWorld, lines: Record<string, unknown>[]): Promise<void> {
  const id = await liveSession(world);
  const log = join(DATA_DIR, "sessions", id, "event-log.jsonl");
  await appendFile(log, lines.map((l) => `${JSON.stringify(l)}\n`).join(""), "utf8");
}

test.describe.serial("M3 — timeline view (tickets 05–07)", () => {
  test("renders steps, take-over marker and a note that survives reopen", async ({ world, page }) => {
    await seedEvents(world, [
      { kind: "tool.begin", ts: "2026-09-02T10:00:01.000Z", id: "1", tool: "browser_navigate", params: { url: "https://example.com/a" } },
      { kind: "tool.end", ts: "2026-09-02T10:00:02.000Z", id: "1", ok: true, outcome: {} },
      { kind: "tool.begin", ts: "2026-09-02T10:00:03.000Z", id: "2", tool: "browser_screenshot", params: { fullPage: false } },
      { kind: "tool.end", ts: "2026-09-02T10:00:04.000Z", id: "2", ok: true, outcome: { result: { assetName: "shot.png" } } },
      { kind: "intervention", ts: "2026-09-02T10:00:05.000Z", reason: "kill-switch", tabId: 3 },
    ]);
    await seedScreenshotInto(page, world, "shot.png");

    await page.goto(appUrl(""));
    await page.getByRole("button", { name: "timeline" }).first().click();

    // Two step entries + one take-over marker (badge text differs).
    await expect(page.locator(".step").filter({ hasText: "browser_navigate" })).toHaveCount(1);
    await expect(page.locator(".step").filter({ hasText: "browser_screenshot" })).toHaveCount(1);
    await expect(page.locator(".step.intervention")).toHaveText(/人工接管/);

    // Add a note to the first step; it renders as a saved note immediately.
    const firstRow = page.locator(".step").filter({ hasText: "browser_navigate" });
    const input = firstRow.locator(".note-input");
    await input.fill("我在这里接管");
    await firstRow.locator("button", { hasText: "保存" }).click();
    await expect(firstRow).toContainText("我在这里接管");

    // Reload to prove the note was persisted server-side (app resets to the
    // session list on reload, so re-enter the timeline view).
    await page.reload();
    await page.getByRole("button", { name: "timeline" }).first().click();
    await expect(page.locator(".step").filter({ hasText: "browser_navigate" })).toContainText("我在这里接管");
  });

  test("export ZIP and export PNG trigger downloads", async ({ world, page }) => {
    await page.goto(appUrl(""));
    await page.getByRole("button", { name: "timeline" }).first().click();
    await expect(page.getByRole("button", { name: "export ZIP" })).toBeEnabled();

    const zipPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "export ZIP" }).click();
    const zip = await zipPromise;
    expect(zip.suggestedFilename()).toMatch(/\.zip$/);

    // PNG long-image: rendered from the (empty) journal without an error badge.
    const pngPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "export PNG" }).click();
    const png = await pngPromise;
    expect(png.suggestedFilename()).toMatch(/-timeline\.png$/);
    const path = await png.path();
    expect(path).toBeTruthy();
    // Well-formed PNG: starts with the 8-byte signature.
    const head = (await readFile(path)).subarray(0, 8);
    expect(Array.from(head)).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });
});