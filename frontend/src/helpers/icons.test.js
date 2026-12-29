import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const publicDir = fileURLToPath(new URL("../../public/", import.meta.url));
const file = (name) => readFileSync(`${publicDir}${name.replace(/^\//, "")}`);
const html = readFileSync(fileURLToPath(new URL("../../index.html", import.meta.url)), "utf8");
const manifest = JSON.parse(file("manifest.json"));
const routes = JSON.parse(file("_routes.json"));

const linked = [...html.matchAll(/<link rel="(icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)]
  .map(([, rel, href]) => ({ rel, href }));

const pngSize = (data) => {
  expect(data.subarray(1, 4).toString("ascii")).toBe("PNG");
  return `${data.readUInt32BE(16)}x${data.readUInt32BE(20)}`;
};

describe("the site's icons", () => {
  it("offers a drawing, a bitmap for browsers without SVG icons, and one for iPhones", () => {
    expect(linked).toEqual([
      { rel: "icon", href: "/favicon.ico" },
      { rel: "icon", href: "/logo.svg" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
    ]);
    expect(pngSize(file("apple-touch-icon.png"))).toBe("180x180");
  });

  it("holds the three sizes a tab, a taskbar and a bookmark ask for", () => {
    const ico = file("favicon.ico");
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, index) => {
      const at = 6 + 16 * index;
      const data = ico.subarray(ico.readUInt32LE(at + 12), ico.readUInt32LE(at + 12) + ico.readUInt32LE(at + 8));
      expect(pngSize(data)).toBe(`${ico.readUInt8(at)}x${ico.readUInt8(at)}`);
      return ico.readUInt8(at);
    });
    expect(sizes).toEqual([16, 32, 48]);
  });

  it("names only files that exist, at the size they have", () => {
    const bitmaps = manifest.icons.filter((icon) => icon.type === "image/png");
    expect(bitmaps.map((icon) => icon.sizes)).toEqual(["192x192", "512x512"]);
    for (const icon of bitmaps) expect(pngSize(file(icon.src)), icon.src).toBe(icon.sizes);
    expect(manifest.icons.some((icon) => icon.src === "/logo.svg")).toBe(true);
  });

  // They are plain files; the Pages Function has nothing to add to them.
  it("keeps every one of them away from the Pages Function", () => {
    for (const { href } of linked) expect(routes.exclude).toContain(href);
    for (const { src } of manifest.icons) expect(routes.exclude).toContain(src);
  });
});
