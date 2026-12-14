import { describe, expect, it, vi } from "vitest";
import { selectStablePaperVersion } from "../../smoke/paper_version";

describe("smoke Paper version selection", () => {
  it("chooses the first matching version with a stable build", async () => {
    const hasStableBuild = vi.fn(async (version: string) => version === "26.1");
    await expect(
      selectStablePaperVersion(
        ["27.1", "26.2", "26.1", "26.0", "1.21"],
        "26",
        hasStableBuild,
      ),
    ).resolves.toBe("26.1");
    expect(hasStableBuild.mock.calls).toEqual([["26.2"], ["26.1"]]);
  });

  it("reports when matching versions have no stable builds", async () => {
    await expect(
      selectStablePaperVersion(["26.2", "26.1"], "26", async () => false),
    ).rejects.toThrow(
      "No Paper 26.x version has a stable build. Candidates: 26.2, 26.1",
    );
  });

  it("reports when no versions match the requested major", async () => {
    const hasStableBuild = vi.fn();
    await expect(
      selectStablePaperVersion(["260.1", "1.26"], "26", hasStableBuild),
    ).rejects.toThrow(
      "No Paper 26.x version has a stable build. Candidates: (none)",
    );
    expect(hasStableBuild).not.toHaveBeenCalled();
  });

  it("propagates build lookup failures instead of skipping them", async () => {
    const hasStableBuild = vi
      .fn()
      .mockRejectedValue(new Error("lookup failed"));
    await expect(
      selectStablePaperVersion(["26.2", "26.1"], "26", hasStableBuild),
    ).rejects.toThrow("lookup failed");
    expect(hasStableBuild).toHaveBeenCalledTimes(1);
  });
});
