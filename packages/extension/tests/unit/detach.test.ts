import { describe, expect, it } from "vitest";
import { classifyAttachError, classifyDetach } from "../../src/kernel/detach";

describe("classifyDetach", () => {
  it("maps target_closed to tab-closed", () => {
    expect(classifyDetach("target_closed")).toBe("tab-closed");
  });

  it("maps canceled_by_user to user-opted-out (never re-attach)", () => {
    expect(classifyDetach("canceled_by_user")).toBe("user-opted-out");
  });

  it("treats missing/unknown reasons as the DevTools contention case", () => {
    expect(classifyDetach(undefined)).toBe("devtools");
    expect(classifyDetach("something_new")).toBe("devtools");
  });
});

describe("classifyAttachError", () => {
  it("recognizes the DevTools single-client error", () => {
    expect(classifyAttachError('Cannot attach to this target. Error: Another debugger with id 1 is already attached')).toBe(
      "already-attached",
    );
  });

  it("recognizes a gone tab", () => {
    expect(classifyAttachError("No tab with given id 42")).toBe("tab-gone");
  });

  it("recognizes unattachable targets", () => {
    expect(classifyAttachError("Cannot attach to this target.")).toBe("unattachable");
  });

  it("falls back to unknown", () => {
    expect(classifyAttachError("weird future error")).toBe("unknown");
  });
});
