import { describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import snapshot from "../data/tierCensus.json";
import { CENSUS_FROM_PAGE, CENSUS_TAG_ID, censusJson } from "./censusInPage";

const page = (json) => new JSDOM(`<div id="root"></div><script type="application/json" id="${CENSUS_TAG_ID}">${json}</script>`).window.document;
// The module the build puts in place of the file, run against a page.
const read = (document) => new Function("document", CENSUS_FROM_PAGE.replace("export default", "return"))(document);

describe("the census reading that travels in the page", () => {
  it("reaches the app exactly as the nightly job committed it", () => {
    expect(read(page(censusJson(snapshot)))).toEqual(snapshot);
  });

  it("cannot end its own tag", () => {
    const hostile = { note: "</script><img src=x>" };
    const document = page(censusJson(hostile));
    expect(document.querySelector("img")).toBeNull();
    expect(read(document)).toEqual(hostile);
  });

  // The pages then show what they show without a snapshot, and ask the API.
  it("is simply absent on a page without it", () => {
    expect(read(new JSDOM("<p>old page</p>").window.document)).toBeNull();
  });
});
