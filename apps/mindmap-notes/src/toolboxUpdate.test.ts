import { expect, it, vi } from "vitest";
import { checkUpdateSources } from "./toolboxUpdateSources";

it("checks GitHub when the mirror has no newer toolbox version", async () => {
  const check = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ version: "0.8.0" });
  await expect(checkUpdateSources(check)).resolves.toEqual({ version: "0.8.0" });
  expect(check.mock.calls).toEqual([["gitee"], ["github"]]);
});

it("keeps a healthy mirror and reports total failure", async () => {
  const check = vi.fn().mockResolvedValueOnce({ version: "0.8.0" });
  await expect(checkUpdateSources(check)).resolves.toEqual({ version: "0.8.0" });
  expect(check).toHaveBeenCalledTimes(1);
  await expect(checkUpdateSources(() => Promise.reject(Error("offline")))).rejects.toThrow("offline");
});
