import { describe, it, expect } from "vitest";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import en from "./en.json";
import ua from "./ua.json";

const SRC = fileURLToPath(new URL("..", import.meta.url));

const leaves = (node, path = "") =>
  Object.entries(node).flatMap(([key, value]) =>
    typeof value === "object" ? leaves(value, `${path}${key}.`) : [`${path}${key}`]);

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// t("a.b") and t(`a.${x}.b`), as the pattern each of them can stand for.
const asked = globSync("**/*.{js,jsx}", { cwd: SRC })
  .filter((file) => !/\.test\.jsx?$/.test(file))
  .flatMap((file) => {
    const source = readFileSync(join(SRC, file), "utf8");
    const plain = [...source.matchAll(/\bt\(\s*(["'])([\w.]+)\1/g)].map((match) => escaped(match[2]));
    const built = [...source.matchAll(/\bt\(\s*`([\w.]+(?:\$\{[^{}`]+\}[\w.]*)+)`/g)]
      .map((match) => match[1].split(/\$\{[^{}`]+\}/).map(escaped).join(".+"));
    return [...new Set([...plain, ...built])].map((pattern) => ({ file, pattern }));
  });

// A missing string is not an error anywhere: the page just prints its key.
describe("every text the code asks for", () => {
  it("finds the calls it is meant to be checking", () => {
    expect(asked.length).toBeGreaterThan(300);
  });

  it.each([["en", en], ["ua", ua]])("exists in %s", (_language, dictionary) => {
    const known = leaves(dictionary);
    const missing = asked.filter(({ pattern }) => {
      const wanted = new RegExp(`^${pattern}$`);
      return !known.some((key) => wanted.test(key));
    });
    expect(missing.map(({ file, pattern }) => `${file}: ${pattern}`)).toEqual([]);
  });
});
