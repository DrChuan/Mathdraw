/** A stale mirror or an unavailable endpoint still allows the GitHub fallback. */
export async function checkUpdateSources<T>(check: (source: "gitee" | "github") => Promise<T | null>): Promise<T | null> {
  let responded = false;
  let lastError: unknown;
  for (const source of ["gitee", "github"] as const) {
    try {
      const update = await check(source);
      responded = true;
      if (update) return update;
    } catch (error) {
      lastError = error;
    }
  }
  if (!responded) throw lastError ?? Error("暂时无法检查更新");
  return null;
}
