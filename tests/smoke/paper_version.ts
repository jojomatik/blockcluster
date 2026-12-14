import type { APIRequestContext } from "@playwright/test";

export async function selectStablePaperVersion(
  request: APIRequestContext,
  major: string,
): Promise<string> {
  const versionsResponse = await request.get("/api/paper/versions");
  if (!versionsResponse.ok())
    throw new Error(
      `Could not load Paper versions: HTTP ${versionsResponse.status()}`,
    );
  const versions = (await versionsResponse.json()) as string[];
  const candidates = versions.filter((version) =>
    version.startsWith(`${major}.`),
  );
  for (const version of candidates) {
    const response = await request.get(
      `/api/paper/versions/${encodeURIComponent(version)}/builds`,
    );
    if (!response.ok())
      throw new Error(
        `Could not load Paper ${version} builds: HTTP ${response.status()}`,
      );
    const builds = (await response.json()) as unknown[];
    if (builds.length > 0) return version;
  }
  throw new Error(
    `No Paper ${major}.x version has a stable build. Candidates: ${candidates.join(", ") || "(none)"}`,
  );
}
