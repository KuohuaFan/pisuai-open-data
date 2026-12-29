import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("legal workspace navigation and scheduling copy", () => {
  it("keeps manual publication truthful while scheduling stays disabled", () => {
    const home = readFileSync(new URL("../client/src/pages/Home.tsx", import.meta.url), "utf8");
    expect(home).toContain("正式排程未啟用");
    expect(home).not.toContain('value="48h"');
    expect(home).not.toContain("每兩天產生的是待審草稿");
    expect(home).toContain('href="/legal"');
  });
  it("includes stable legal routes and preserves legacy public pages", () => {
    const manifest = JSON.parse(readFileSync(new URL("../client/public/manus-routes.json", import.meta.url), "utf8"));
    const paths = manifest.routes.map((r: {path: string}) => r.path);
    for (const path of ["/", "/sources", "/government-data", "/reports", "/legal", "/legal/methodology"]) expect(paths).toContain(path);
    expect(new Set(paths).size).toBe(paths.length);
  });
});
