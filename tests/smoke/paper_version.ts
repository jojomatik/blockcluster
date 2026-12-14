export async function selectStablePaperVersion(
  versions: string[],
  major: string,
  hasStableBuild: (version: string) => Promise<boolean>,
): Promise<string> {
  const candidates = versions.filter((version) =>
    version.startsWith(`${major}.`),
  );
  for (const version of candidates) {
    if (await hasStableBuild(version)) return version;
  }
  throw new Error(
    `No Paper ${major}.x version has a stable build. Candidates: ${candidates.join(", ") || "(none)"}`,
  );
}
