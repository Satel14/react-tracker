import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { setDefaultLanguage, setLanguage, setTranslations, translate } from "react-switch-lang";
import AggregateHeatmap from "./AggregateHeatmap";
import { getAggregateHeatmap } from "../../api/player";
import en from "../../Language/en.json";
import ua from "../../Language/ua.json";

vi.mock("../../api/player", () => ({
  getAggregateHeatmap: vi.fn(() =>
    Promise.resolve({
      data: { map: "Baltic_Main", mapMax: 8160, matchesCount: 3, layers: { drop: [{ x: 1, y: 1 }], kill: [], death: [] } },
    })
  ),
}));

const t = (k, p) => (p ? `${k}:${p.count}` : k);

test("shows the sample count after loading", async () => {
  render(<AggregateHeatmap rawMapName="Baltic_Main" matches={[{ id: "m1", rawMapName: "Baltic_Main" }]} shard="steam" accountId="account.1" playerName="Me" t={t} />);
  await waitFor(() => expect(screen.getByText("pages.maps.sampleCount:3")).toBeInTheDocument());
});

const say = (key, vars) => (vars ? `${key}:${JSON.stringify(vars)}` : key);
const text = (start) => screen.queryByText((content) => content.startsWith(start));

const answer = (matchesCount, extra = {}) => ({
  status: 200,
  data: { map: "Baltic_Main", mapMax: 8160, matchesCount, failed: 0, layers: { drop: [{ x: 100, y: 200 }], kill: [], death: [] }, ...extra },
});
const matches = [
  { id: "m1", rawMapName: "Baltic_Main" },
  { id: "m2", rawMapName: "Desert_Main" },
  { id: "m3", rawMapName: "Baltic_Main" },
  { id: "m4", rawMapName: "Baltic_Main" },
];
const heatmap = (props = {}) => (
  <AggregateHeatmap rawMapName="Baltic_Main" matches={matches} shard="steam" accountId="account.1" playerName="Me" t={say} {...props} />
);
const asked = () => getAggregateHeatmap.mock.calls.map(([body]) => body.matchIds.join());

beforeEach(() => {
  getAggregateHeatmap.mockReset();
});

describe("one request per match", () => {
  it("asks for the next match only when the one before has answered, and counts as it goes", async () => {
    const answers = [];
    getAggregateHeatmap.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    render(heatmap());

    expect(asked()).toEqual(["m1"]);
    expect(getAggregateHeatmap).toHaveBeenCalledWith({ shard: "steam", accountId: "account.1", playerName: "Me", map: "Baltic_Main", matchIds: ["m1"] });
    expect(screen.getByText('pages.maps.reading:{"n":1,"total":3}')).toBeInTheDocument();

    await act(async () => { answers[0](answer(1)); });
    expect(asked()).toEqual(["m1", "m3"]);
    expect(screen.getByText('pages.maps.reading:{"n":2,"total":3}')).toBeInTheDocument();
    expect(text("pages.maps.someFailed")).toBeNull();

    await act(async () => { answers[1](answer(2)); });
    await act(async () => { answers[2](answer(3)); });
    expect(asked()).toEqual(["m1", "m3", "m4"]);
    expect(text('pages.maps.sampleCount:{"count":3')).toBeInTheDocument();
    expect(text("pages.maps.reading")).toBeNull();
  });

  it("does not ask twice for a match when the visitor comes back to its map", async () => {
    getAggregateHeatmap.mockImplementation(({ matchIds: [id] }) => Promise.resolve(answer(id === "m2" ? 1 : 3)));
    const { rerender } = render(heatmap());
    await waitFor(() => expect(text("pages.maps.sampleCount")).toBeInTheDocument());

    rerender(heatmap({ rawMapName: "Desert_Main" }));
    await waitFor(() => expect(text('pages.maps.sampleCount:{"count":1')).toBeInTheDocument());
    rerender(heatmap());

    expect(text('pages.maps.sampleCount:{"count":3')).toBeInTheDocument();
    expect(asked()).toEqual(["m1", "m3", "m4", "m2"]);
  });

  it("keeps an answer that comes after the visitor has moved on to another map", async () => {
    let answerFirst;
    getAggregateHeatmap
      .mockImplementationOnce(() => new Promise((resolve) => { answerFirst = resolve; }))
      .mockImplementation(({ matchIds: [id] }) => Promise.resolve(answer(id === "m2" ? 1 : 3)));
    const { rerender } = render(heatmap());
    await act(async () => { rerender(heatmap({ rawMapName: "Desert_Main" })); });
    await act(async () => { answerFirst(answer(1)); });
    expect(text('pages.maps.sampleCount:{"count":1')).toBeInTheDocument();

    await act(async () => { rerender(heatmap()); });
    await waitFor(() => expect(text('pages.maps.sampleCount:{"count":3')).toBeInTheDocument());
    expect(asked()).toEqual(["m1", "m2", "m3", "m4"]);
  });

  it("skips the maps the visitor only passes while a match is being read", async () => {
    let answerFirst;
    getAggregateHeatmap
      .mockImplementationOnce(() => new Promise((resolve) => { answerFirst = resolve; }))
      .mockResolvedValue(answer(1));
    const all = [...matches, { id: "m5", rawMapName: "Tiger_Main" }, { id: "m6", rawMapName: "Neon_Main" }];
    const { rerender } = render(heatmap({ matches: all }));
    for (const rawMapName of ["Desert_Main", "Baltic_Main", "Tiger_Main", "Neon_Main"]) {
      await act(async () => { rerender(heatmap({ matches: all, rawMapName })); });
    }
    expect(asked()).toEqual(["m1"]);
    expect(text('pages.maps.reading:{"n":1,"total":1}')).toBeInTheDocument();

    await act(async () => { answerFirst(answer(1)); });
    expect(asked()).toEqual(["m1", "m6"]);
    expect(text('pages.maps.sampleCount:{"count":1')).toBeInTheDocument();
  });

  it("asks only for the new match when the profile was updated", async () => {
    getAggregateHeatmap.mockResolvedValue(answer(3));
    const { rerender } = render(heatmap());
    await waitFor(() => expect(text("pages.maps.sampleCount")).toBeInTheDocument());

    await act(async () => { rerender(heatmap({ matches: [{ id: "m5", rawMapName: "Baltic_Main" }, ...matches] })); });
    expect(asked()).toEqual(["m1", "m3", "m4", "m5"]);
  });
});

describe("when matches do not load", () => {
  it("says how many are missing, keeps the map and asks again only for them", async () => {
    getAggregateHeatmap.mockImplementation(({ matchIds: [id] }) => Promise.resolve(id === "m3" ? answer(1, { failed: 1 }) : answer(2)));
    render(heatmap());
    expect(await screen.findByText('pages.maps.someFailed:{"failed":1,"total":3}')).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /erangel/i })).toBeInTheDocument();
    expect(text('pages.maps.sampleCount:{"count":2')).toBeInTheDocument();

    getAggregateHeatmap.mockClear();
    getAggregateHeatmap.mockResolvedValue(answer(3));
    fireEvent.click(screen.getByRole("button", { name: "pages.playerError.retry" }));
    await waitFor(() => expect(text('pages.maps.sampleCount:{"count":3')).toBeInTheDocument());
    expect(asked()).toEqual(["m3"]);
    expect(text("pages.maps.someFailed")).toBeNull();
  });

  it.each([
    ["a refused request", () => Promise.reject(Object.assign(new Error("Too many"), { status: 429 }))],
    ["an answer that is only a message", () => Promise.resolve({ status: 200, message: "Rate Limit Reached", code: "rate_limited" })],
  ])("stops at %s instead of asking on, and goes on from there on Retry", async (_name, fail) => {
    getAggregateHeatmap.mockResolvedValueOnce(answer(1)).mockImplementationOnce(fail);
    render(heatmap());
    expect(await screen.findByText('pages.maps.someFailed:{"failed":2,"total":3}')).toBeInTheDocument();
    expect(asked()).toEqual(["m1", "m3"]);

    getAggregateHeatmap.mockResolvedValue(answer(3));
    fireEvent.click(screen.getByRole("button", { name: "pages.playerError.retry" }));
    await waitFor(() => expect(text('pages.maps.sampleCount:{"count":3')).toBeInTheDocument());
    expect(asked()).toEqual(["m1", "m3", "m3", "m4"]);
  });

  it.each([
    ["the server says so", answer(0, { failed: 1 })],
    // It swallows the failure and answers with nothing at all.
    ["an older server found nothing", { status: 200, data: { ...answer(0).data, failed: undefined } }],
  ])("never calls a failure an empty map: %s", async (_name, body) => {
    getAggregateHeatmap.mockResolvedValue(body);
    render(heatmap());
    expect(await screen.findByText("pages.maps.failed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "pages.playerError.retry" })).toBeInTheDocument();
    expect(screen.queryByText("pages.maps.aggregateEmpty")).toBeNull();
    expect(screen.queryByRole("img", { name: /erangel/i })).toBeNull();
  });

  it("does not offer to try again when the day's limit is used up", async () => {
    getAggregateHeatmap.mockRejectedValue(Object.assign(new Error("Too much"), { status: 503, payload: { status: 503, code: "daily_limit" } }));
    render(heatmap());
    expect(await screen.findByText("pages.match.failure.daily_limit")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(text("pages.maps.failed")).toBeNull();
  });

  it("does not carry a stop on one map over to the next", async () => {
    getAggregateHeatmap.mockRejectedValueOnce(new Error("Failed to fetch")).mockResolvedValue(answer(1));
    const { rerender } = render(heatmap());
    await screen.findByText("pages.maps.failed");
    rerender(heatmap({ rawMapName: "Desert_Main" }));
    await waitFor(() => expect(text('pages.maps.sampleCount:{"count":1')).toBeInTheDocument());
  });
});

it("says the map is empty only when every match was read", async () => {
  getAggregateHeatmap.mockResolvedValue(answer(0));
  render(heatmap());
  expect(await screen.findByText("pages.maps.aggregateEmpty")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "pages.playerError.retry" })).toBeNull();
});

describe("the number of matches in words", () => {
  const Translated = translate(AggregateHeatmap);

  beforeAll(() => setTranslations({ en, ua }));
  afterAll(() => {
    setTranslations({});
    setDefaultLanguage("en");
  });

  it.each([
    ["ua", 1, "1 матч у вибірці"],
    ["ua", 3, "3 матчі у вибірці"],
    ["ua", 5, "5 матчів у вибірці"],
    ["en", 1, "1 match in sample"],
    ["en", 5, "5 matches in sample"],
  ])("%s, %i: %s", async (language, count, words) => {
    setLanguage(language);
    getAggregateHeatmap.mockResolvedValue(answer(count));
    render(<Translated rawMapName="Baltic_Main" matches={matches} shard="steam" accountId="account.1" playerName="Me" />);
    expect(await screen.findByText(words)).toBeInTheDocument();
  });
});

describe("the picture", () => {
  const proto = HTMLCanvasElement.prototype;
  const { getContext } = proto;
  let last;
  let points;

  // jsdom has no canvas: this one remembers the last picture put on each layer
  // and how many points the heat was made of.
  beforeEach(() => {
    last = {};
    points = 0;
    vi.stubGlobal("Image", class { set src(_url) { this.onload?.(); } });
    proto.getContext = function context() {
      const layer = this.className || "heat";
      return {
        setTransform() {}, fillRect() {}, beginPath() {}, fill() {}, putImageData() {},
        clearRect: () => { if (layer === "heat") points = 0; },
        arc: () => { if (layer === "heat") points += 1; },
        createRadialGradient: () => ({ addColorStop() {} }),
        createLinearGradient: () => ({ addColorStop() {} }),
        getImageData: () => ({ data: new Uint8ClampedArray(1024) }),
        drawImage: (_image, ...at) => { last[layer] = at; },
      };
    };
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 600, height: 600, top: 0, left: 0 });
  });

  afterEach(() => {
    proto.getContext = getContext;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("lies exactly on the map, at the fit and after zooming in on a spot", async () => {
    getAggregateHeatmap.mockResolvedValue(answer(3));
    render(heatmap());
    await waitFor(() => expect(last["map-stage__fx"]).toEqual([0, 0, 600, 600]));
    expect(last["map-stage__bg"]).toEqual([0, 0, 600, 600]);

    const stage = screen.getByRole("img", { name: /erangel/i });
    for (let i = 0; i < 5; i += 1) fireEvent.wheel(stage, { deltaY: -120, clientX: 450, clientY: 480 });
    const [x, y, side] = last["map-stage__fx"];
    expect(last["map-stage__fx"]).toEqual(last["map-stage__bg"]);
    expect(side).toBeGreaterThan(2000);
    // The point under the cursor stays under it.
    expect(x + (450 / 600) * side).toBeCloseTo(450, 6);
    expect(y + (480 / 600) * side).toBeCloseTo(480, 6);
  });

  it("is made of the layers that are switched on", async () => {
    const at = { x: 100, y: 200 };
    getAggregateHeatmap.mockResolvedValue(answer(3, { layers: { drop: [at], kill: [at, at], death: [at, at, at, at] } }));
    render(heatmap());
    await waitFor(() => expect(points).toBe(3));
    fireEvent.click(screen.getByRole("checkbox", { name: "pages.maps.layerKill" }));
    expect(points).toBe(1);
    fireEvent.click(screen.getByRole("checkbox", { name: "pages.maps.layerDeath" }));
    expect(points).toBe(5);
  });
});
