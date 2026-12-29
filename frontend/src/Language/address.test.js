import { expect, test } from "vitest";
import ua from "./ua.json";

const texts = (node, path = "") =>
  Object.entries(node).flatMap(([key, value]) =>
    typeof value === "object" ? texts(value, `${path}${key}.`) : [{ key: `${path}${key}`, text: value }]);

const FORMAL = /(?<!\p{L})(?:ви|вас|вам|вами|ваш\p{L}*|\p{L}+(?:іть|йте|мте|жте|ньте|тесь|єте|єтеся|ите|итеся))(?!\p{L})/giu;
const NOT_A_VERB = ["навіть"];

// "Спробуй" on one page and "Спробуйте" on the next read like two sites.
test("every Ukrainian text speaks to the reader the same way, as «ти»", () => {
  const formal = texts(ua).flatMap(({ key, text }) =>
    [...text.matchAll(FORMAL)].map(([word]) => word.toLowerCase()).filter((word) => !NOT_A_VERB.includes(word)).map((word) => `${key}: ${word}`));
  expect(formal).toEqual([]);
});

test("knows the formal forms it looks for", () => {
  for (const word of ["Спробуйте", "натисніть", "Зачекайте", "користуєтеся", "стежите", "вашого", "Ви"]) {
    expect(word.match(FORMAL), word).toHaveLength(1);
  }
});
