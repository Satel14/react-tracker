import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { smallRankIcon } from "./rankIcons";

const FOLDER = path.resolve(import.meta.dirname, "../../public/images/ranks/opgg");

describe("smallRankIcon", () => {
  it("points every rank icon at a small copy that exists", () => {
    const icons = fs.readdirSync(FOLDER).filter((name) => name.endsWith(".webp"));
    expect(icons.length).toBeGreaterThan(30);
    for (const name of icons) {
      const small = smallRankIcon(`/images/ranks/opgg/${name}`);
      expect(small).toBe(`/images/ranks/opgg/small/${name}`);
      expect(fs.statSync(path.join(FOLDER, "small", name)).size).toBeLessThan(12 * 1024);
    }
  });

  it("leaves everything else alone", () => {
    for (const url of ["/images/ranks/opgg/gold-1.png", "https://example.com/x.webp", "/images/ranks/opgg/small/gold-1.webp", "", null, undefined]) {
      expect(smallRankIcon(url)).toBe(url);
    }
  });
});
