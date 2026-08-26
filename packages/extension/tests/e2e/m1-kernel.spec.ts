import { existsSync, readFileSync } from "node:fs";
import { FIXTURE_URL, type TestWorld, expect, test } from "./fixtures";

interface SnapElement {
  id: string;
  role: string;
  name: string;
  value?: string;
}

interface SnapshotPayload {
  tabId: number;
  url: string;
  title: string;
  mode: string;
  tree: string;
  elements: SnapElement[];
}

async function snapshot(world: TestWorld): Promise<SnapshotPayload> {
  const res = await world.driver.callTool("browser_snapshot");
  expect(res.ok, JSON.stringify(res.error ?? res.result?.url)).toBe(true);
  return res.result as SnapshotPayload;
}

function elementIdByName(elements: SnapElement[], name: string): string {
  const hit = elements.find((e) => e.name === name);
  if (!hit) throw new Error(`no element named "${name}" in snapshot:\n${JSON.stringify(elements, null, 2)}`);
  return hit.id;
}

function isPng(path: string): boolean {
  const header = readFileSync(path).subarray(0, 8);
  return header.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

test.describe.serial("M1 kernel — full stack", () => {
  test("navigate + snapshot: tree and interactive index", async ({ world }) => {
    const nav = await world.driver.callTool("browser_navigate", { url: FIXTURE_URL });
    expect(nav.ok, JSON.stringify(nav)).toBe(true);

    // Wait out any navigation gap, then assert on the settled index.
    let snap: SnapshotPayload | null = null;
    for (let i = 0; i < 24 && !snap; i++) {
      const res = await world.driver.callTool("browser_snapshot");
      if (res.ok) {
        const candidate = res.result as SnapshotPayload;
        if (candidate.url.startsWith(FIXTURE_URL)) snap = candidate;
      }
      if (!snap) await new Promise((r) => setTimeout(r, 250));
    }
    if (!snap) throw new Error("snapshot never settled on the fixture page");
    expect(snap.title).toContain("jx-baa e2e fixture");

    // Tree carries headings and landmarks.
    expect(snap.tree).toContain("[h1]");
    expect(snap.tree).toContain("jx-baa kernel fixture");

    // Interactive elements are indexed with roles/names.
    const names = snap.elements.map((e) => e.name);
    expect(names).toContain("Increment");
    expect(names).toContain("Documentation link");
    expect(names).toContain("Emit console log");
    const input = snap.elements.find((e) => e.name === "Name");
    expect(input?.role).toBe("textbox");
  });

  test("click by elementId drives trusted input", async ({ world }) => {
    const snap = await snapshot(world);
    const incrementId = elementIdByName(snap.elements, "Increment");

    const click = await world.driver.callTool("browser_click", { elementId: incrementId });
    expect(click.ok, JSON.stringify(click)).toBe(true);
    expect(click.result.clicked.elementId).toBe(incrementId);

    const after = await snapshot(world);
    expect(after.tree).toMatch(/Count:\s*1\b/);
  });

  test("type replaces a value; append adds to it", async ({ world }) => {
    const snap = await snapshot(world);
    const nameInputId = elementIdByName(snap.elements, "Name");

    const typed = await world.driver.callTool("browser_type", { elementId: nameInputId, text: "hello" });
    expect(typed.ok, JSON.stringify(typed)).toBe(true);
    expect(typed.result.target.cleared).toBe(true);

    let after = await snapshot(world);
    expect(after.elements.find((e) => e.id === nameInputId)?.value).toBe("hello");

    const appended = await world.driver.callTool("browser_type", {
      elementId: nameInputId,
      text: " world",
      append: true,
    });
    expect(appended.ok, JSON.stringify(appended)).toBe(true);

    after = await snapshot(world);
    expect(after.elements.find((e) => e.id === nameInputId)?.value).toBe("hello world");
  });

  test("type submit=true presses Enter", async ({ world }) => {
    const snap = await snapshot(world);
    const queryId = elementIdByName(snap.elements, "Query");

    const typed = await world.driver.callTool("browser_type", {
      elementId: queryId,
      text: "kernel",
      submit: true,
    });
    expect(typed.ok, JSON.stringify(typed)).toBe(true);
    expect(typed.result.submitted).toBe(true);

    const after = await snapshot(world);
    expect(after.tree).toContain("submitted:kernel");
  });

  test("viewport screenshot saves a PNG asset", async ({ world }) => {
    const shot = await world.driver.callTool("browser_screenshot", {});
    expect(shot.ok, JSON.stringify(shot)).toBe(true);
    expect(shot.result.method).toBe("captureVisibleTab");
    expect(existsSync(shot.result.savedPath)).toBe(true);
    expect(isPng(shot.result.savedPath), `${shot.result.savedPath} must be a PNG`).toBe(true);
  });

  test("fullPage screenshot exceeds viewport via captureBeyondViewport or fallback", async ({ world }) => {
    const shot = await world.driver.callTool("browser_screenshot", { fullPage: true });
    expect(shot.ok, JSON.stringify(shot)).toBe(true);
    // The fixture's tall section is 2600px — far beyond the 720px viewport.
    expect(Number(shot.result.height)).toBeGreaterThan(2000);
    // Both paths are acceptable; the taken one gets recorded for the ticket backfill.
    expect(["captureBeyondViewport", "metrics-override"]).toContain(shot.result.method);
    expect(isPng(shot.result.savedPath)).toBe(true);
    console.log(`[e2e] fullPage method used: ${shot.result.method} (${shot.result.width}x${shot.result.height})`);
  });

  test("console messages are captured from Runtime domain", async ({ world }) => {
    const snap = await snapshot(world);
    for (const label of ["Emit console log", "Emit console warning", "Emit console error"]) {
      const click = await world.driver.callTool("browser_click", { elementId: elementIdByName(snap.elements, label) });
      expect(click.ok, JSON.stringify(click)).toBe(true);
    }
    await new Promise((r) => setTimeout(r, 700));

    const logs = await world.driver.callTool("browser_console_messages", {});
    expect(logs.ok, JSON.stringify(logs)).toBe(true);
    const joined = logs.result.messages
      .map((m: { level: string; text: string }) => `${m.level}:${m.text}`)
      .join("\n");
    expect(joined).toContain("fixture-info-message");
    expect(joined).toContain("fixture-warning-message");
    expect(joined).toContain("fixture-error-message");
    const levels = logs.result.messages.map((m: { level: string }) => m.level);
    expect(levels).toContain("warning");
    expect(levels).toContain("error");
  });

  test("network log records requests with status", async ({ world }) => {
    const snap = await snapshot(world);
    const click = await world.driver.callTool("browser_click", {
      elementId: elementIdByName(snap.elements, "Fetch data"),
    });
    expect(click.ok, JSON.stringify(click)).toBe(true);
    await new Promise((r) => setTimeout(r, 700));

    const net = await world.driver.callTool("browser_network_log", {});
    expect(net.ok, JSON.stringify(net)).toBe(true);
    const entry = net.result.requests.find((r: { url: string }) => r.url.endsWith("/api/data"));
    expect(entry, JSON.stringify(net.result.requests)).toBeTruthy();
    expect(entry.status).toBe(200);
    expect(entry.mimeType).toContain("application/json");
  });

  test("tabs list/new/select/close round trip", async ({ world }) => {
    const listed = await world.driver.callTool("browser_tabs", { action: "list" });
    expect(listed.ok).toBe(true);
    expect(listed.result.tabs.some((t: { url: string | null }) => t.url?.startsWith(FIXTURE_URL))).toBe(true);

    const created = await world.driver.callTool("browser_tabs", { action: "new", url: `${FIXTURE_URL}?tab=second` });
    expect(created.ok).toBe(true);
    const newTabId = created.result.tabId;

    const selected = await world.driver.callTool("browser_tabs", { action: "select", tabId: newTabId });
    expect(selected.ok).toBe(true);

    const closed = await world.driver.callTool("browser_tabs", { action: "close", tabId: newTabId });
    expect(closed.ok).toBe(true);
  });

  test("stale element id returns structured ELEMENT_NOT_FOUND", async ({ world }) => {
    const stale = await world.driver.callTool("browser_click", { elementId: "e9999" });
    expect(stale.ok).toBe(false);
    expect(stale.error?.code).toBe("ELEMENT_NOT_FOUND");
  });

  test("probe: chrome:// target behavior (unverified item ①)", async ({ world }) => {
    const nav = await world.driver.callTool("browser_navigate", { url: "chrome://version/" });
    expect(nav.ok, JSON.stringify(nav)).toBe(true);
    await new Promise((r) => setTimeout(r, 800));

    const snap = await world.driver.callTool("browser_snapshot");
    if (snap.ok) {
      const payload = snap.result as SnapshotPayload;
      console.log(`[e2e] chrome:// probe: SNAPSHOT OK via mode=${payload.mode} title="${payload.title}"`);
    } else {
      console.log(
        `[e2e] chrome:// probe: structured error code=${(snap.error as { code?: string }).code} message=${JSON.stringify(snap.error)}`,
      );
      // Whatever happens must be structured and fast — never a hang.
      expect(String((snap.error as { code?: string }).code ?? "")).not.toBe("TIMEOUT");
    }

    // Restore a normal target for any later work.
    const restore = await world.driver.callTool("browser_navigate", { url: FIXTURE_URL });
    expect(restore.ok).toBe(true);
  });
});
