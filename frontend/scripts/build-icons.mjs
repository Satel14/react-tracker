// One-off generator for the bitmap icons in frontend/public, drawn from logo.svg.
// Usage: npm install in ../backend once (it owns the renderer), then
// node scripts/build-icons.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const { Resvg } = createRequire(new URL("../../backend/package.json", import.meta.url))("@resvg/resvg-js");

const PUBLIC = path.resolve("public");
const logo = readFileSync(path.join(PUBLIC, "logo.svg"), "utf8");

// iOS paints a transparent icon black, so its tile is filled to the corners
// with the gradient of the logo's own disc.
const tile = logo.replace("<!-- Background Circle -->", '<rect width="512" height="512" fill="url(#grad1)"/>');
if (tile === logo) throw new Error("logo.svg has no background circle to extend");

const png = (svg, size) => new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();

// An .ico is a small directory in front of ordinary PNG files.
const ico = (images) => {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, index) => {
    const at = 6 + 16 * index;
    head.writeUInt8(size, at);
    head.writeUInt8(size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map(({ data }) => data)]);
};

const write = (name, data) => {
  writeFileSync(path.join(PUBLIC, name), data);
  console.log(name, `${(data.length / 1024).toFixed(1)} KB`);
};

write("favicon.ico", ico([16, 32, 48].map((size) => ({ size, data: png(logo, size) }))));
write("apple-touch-icon.png", png(tile, 180));
write("logo192.png", png(logo, 192));
write("logo512.png", png(logo, 512));
