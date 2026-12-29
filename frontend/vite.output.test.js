import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const build = (file) => fileURLToPath(new URL(`./build/${file}`, import.meta.url));
const maybe = existsSync(build("index.html")) || process.env.REQUIRE_BUILD ? it : it.skip;

// Each of these is one line in the plugin list of vite.config.js. Without it
// the build still succeeds, and every other test passes.
describe("what the build adds to the finished pages", () => {
  maybe("a content policy, not the place left for one", () => {
    const headers = readFileSync(build("_headers"), "utf8");
    expect(headers).not.toContain("__CONTENT_POLICY__");
    expect(headers).toMatch(/Content-Security-Policy: .*script-src 'self' 'sha256-/);
  });

  maybe("the nightly numbers, so that they do not rename the app's files", () => {
    const [, block] = /<script type="application\/json" id="tier-census">([\s\S]*?)<\/script>/.exec(readFileSync(build("index.html"), "utf8")) ?? [];
    expect(JSON.parse(block)).toMatchObject({ seasonId: expect.any(String) });
  });

  maybe("the early request for a player page's own code", () => {
    expect(readFileSync(build("index.html"), "utf8")).toMatch(/location\.pathname\.indexOf\("\/player\/"\) === 0 \? \["assets\/PlayerPage-/);
  });
});
