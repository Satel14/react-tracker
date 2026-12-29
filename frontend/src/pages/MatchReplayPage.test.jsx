import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useNavigate, useLocation } from "react-router-dom";
import MatchReplayPage from "./MatchReplayPage";
import { getMatchAnalysis, getMatchReplay, getMatchScoreboard } from "../api/player";

vi.mock("../api/player", () => ({
  getMatchReplay: vi.fn(() =>
    Promise.resolve({
      data: {
        matchId: "m1", rawMapName: "Baltic_Main", mapName: "Erangel", mapMax: 8160, duration: 100,
        focalAccountId: "account.me", focalTeamId: 1, totalPlayers: 1, totalTeams: 1,
        players: [{ name: "Me", accountId: "account.me", teamId: 1, isFocal: true, positions: [{ t: 0, x: 10, y: 10 }], deathTime: null, dropTime: null }],
        kills: [],
        zones: [{ t: 0, bx: 0, by: 0, br: 100, wx: 0, wy: 0, wr: 100, phase: 1 }],
      },
    })
  ),
  getMatchAnalysis: vi.fn(() =>
    Promise.resolve({
      data: {
        scoreboard: { teams: [] },
        killFeed: [], damage: null, timeline: null,
        focalAccountId: "account.sg", rawMapName: "Baltic_Main", mapMax: 8160, duration: 100,
      },
    })
  ),
  getMatchScoreboard: vi.fn(() =>
    Promise.resolve({
      data: {
        scoreboard: { teams: [{ rank: 1, teamId: 1, won: true, isFocalTeam: true, players: [
          { name: "ScoreboardGuy", accountId: "account.sg", kills: 2, damageDealt: 200, assists: 0, DBNOs: 0, headshotKills: 0, timeSurvived: 100, isFocal: true },
        ] }] },
        focalAccountId: "account.sg", rawMapName: "Baltic_Main", mapMax: 8160, duration: 100,
      },
    })
  ),
}));

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/match/:platform/:matchId/replay" element={<MatchReplayPage />} />
      </Routes>
    </MemoryRouter>
  );

// The tab lives in the URL, so the URL is what several of these tests assert on.
const UrlProbe = () => {
  const { pathname, search } = useLocation();
  return <span data-testid="url">{pathname + search}</span>;
};

const renderAtWithUrl = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <UrlProbe />
      <Routes>
        <Route path="/match/:platform/:matchId/replay" element={<MatchReplayPage />} />
      </Routes>
    </MemoryRouter>
  );

test("renders the real map after loading replay data", async () => {
  renderAt("/match/steam/m1/replay");
  const img = await screen.findByRole("img", { name: /erangel/i });
  expect(img).toBeInTheDocument();
});

test("shows playback controls after load", async () => {
  renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  expect(screen.getByText("pages.replay.play")).toBeInTheDocument();
});

test("clicking play switches the button to pause", async () => {
  renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  fireEvent.click(screen.getByText("pages.replay.play"));
  expect(screen.getByText("pages.replay.pause")).toBeInTheDocument();
});

test("shows the roster with player names after load", async () => {
  renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  // The name appears twice by design since the HUD landed: once in the focal
  // squad overlay on the map, once in the roster below it.
  expect(document.querySelector(".replay-overlay__member-name").textContent).toBe("Me");
  expect(document.querySelector(".replay-roster__name").textContent).toBe("Me");
});

test("decodes compact replay positions before rendering", async () => {
  getMatchReplay.mockResolvedValueOnce({
    data: {
      format: 2,
      matchId: "m1",
      rawMapName: "Baltic_Main",
      mapName: "Erangel",
      mapMax: 8160,
      duration: 100,
      players: [{
        name: "Compressed Player",
        accountId: "account.compact",
        teamId: 1,
        positions: { t: [0, 10], x: [10, 5], y: [20, -5], h: [100, 80], f: [0, 1] },
        deathTime: null,
        dropTime: null,
      }],
      kills: [],
      zones: [],
      shots: { t: [], a: [], v: [], ax: [], ay: [], vx: [], vy: [], dmg: [] },
    },
  });

  renderAt("/match/steam/m1/replay");

  expect(await screen.findByText("Compressed Player")).toBeInTheDocument();
});

test("clicking a roster row toggles its selection", async () => {
  renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  const row = screen.getByRole("button", { name: /Me/ });
  // The fixture's only player is the focal one, so the replay opens with them
  // already selected. Click once to clear, once more to select again -- which
  // is the toggle this test has always been about.
  fireEvent.click(row);
  expect(row.className).not.toMatch(/is-selected/);
  fireEvent.click(row);
  expect(row.className).toMatch(/is-selected/);
});

test("leads back to the match list the match was opened from", () => {
  renderAt("/match/steam/m1/replay?playerName=Me&accountId=account.me");
  const back = screen.getByRole("link", { name: "pages.replay.back" });
  expect(back).toHaveAttribute("href", "/player/steam/Me?tab=matches");
});

test("switching to the Scoreboard tab loads and renders it", async () => {
  renderAt("/match/steam/m1/replay?accountId=account.me");
  await screen.findByRole("img", { name: /erangel/i });
  fireEvent.click(screen.getByRole("tab", { name: "pages.match.tabScoreboard" }));
  expect(await screen.findByText("ScoreboardGuy")).toBeInTheDocument();
});

test("opens the scoreboard straight from the URL, so a lobby link can be shared", async () => {
  renderAt("/match/steam/m1/replay?accountId=account.me&tab=scoreboard");
  expect(await screen.findByText("ScoreboardGuy")).toBeInTheDocument();
});

test("falls back to the replay tab when the URL names a tab that does not exist", async () => {
  renderAt("/match/steam/m1/replay?tab=nope");
  // The map only renders while the replay tab is the active one.
  expect(await screen.findByRole("img", { name: /erangel/i })).toBeInTheDocument();
});

test("mirrors the active tab in the URL so the view can be shared", async () => {
  renderAtWithUrl("/match/steam/m1/replay?accountId=account.me");
  await screen.findByRole("img", { name: /erangel/i });
  const url = () => screen.getByTestId("url").textContent;

  fireEvent.click(screen.getByRole("tab", { name: "pages.match.tabScoreboard" }));
  await screen.findByText("ScoreboardGuy");
  expect(url()).toContain("tab=scoreboard");
  // The params the page was opened with have to survive the rewrite.
  expect(url()).toContain("accountId=account.me");

  fireEvent.click(screen.getByRole("tab", { name: "pages.match.tabReplay" }));
  expect(url()).toContain("tab=replay");
});

test("shows the scoreboard even when the replay leg failed", async () => {
  // The scoreboard is built from the match record, the replay from telemetry:
  // two independent legs.
  getMatchReplay.mockResolvedValueOnce({ data: null });
  renderAt("/match/steam/m1/replay?accountId=account.me");
  await screen.findByText("pages.replay.errorUnavailable");

  fireEvent.click(screen.getByRole("tab", { name: "pages.match.tabScoreboard" }));
  expect(await screen.findByText("ScoreboardGuy")).toBeInTheDocument();
});

test("keeps the replay's own failure inside the replay tab", async () => {
  getMatchReplay.mockResolvedValueOnce({ data: null });
  renderAt("/match/steam/m1/replay?accountId=account.me");

  expect(await screen.findByText("pages.replay.errorUnavailable")).toBeInTheDocument();
  // Still navigable: the other tabs do not need the replay payload.
  expect(screen.getByRole("tab", { name: "pages.match.tabScoreboard" })).toBeInTheDocument();
});

test("every tab the page offers can be deep-linked", async () => {
  // The URL only knows the tab keys it was told about, so a tab added to the
  // page but not registered would silently refuse to open from a link.
  renderAtWithUrl("/match/steam/m1/replay?accountId=account.me");
  await screen.findByRole("img", { name: /erangel/i });
  const keys = [...document.querySelectorAll(".ant-tabs-tab")].map((n) => n.getAttribute("data-node-key"));
  expect(keys.length).toBeGreaterThan(1);

  // Clicking the tab that is already active fires no change, so the one the
  // page opened on is visited last, once something else has taken over.
  const opened = document.querySelector(".ant-tabs-tab-active")?.getAttribute("data-node-key");
  for (const key of [...keys.filter((k) => k !== opened), opened]) {
    fireEvent.click(document.querySelector(`.ant-tabs-tab[data-node-key="${key}"]`));
    expect(screen.getByTestId("url").textContent).toContain(`tab=${key}`);
    // Writing the key is the easy half and happens for any key at all. What
    // makes it a deep link is that the page reads it back and honours it, so
    // this is the assertion that catches a pane missing from TAB_KEYS.
    expect(document.querySelector(".ant-tabs-tab-active")?.getAttribute("data-node-key")).toBe(key);
  }
});

test("asks again when the match changes while a non-replay tab is active", async () => {
  getMatchScoreboard.mockImplementation((id) =>
    Promise.resolve({
      data: {
        scoreboard: { teams: [{ rank: 1, teamId: 1, won: true, isFocalTeam: true, players: [
          { name: id === "m2" ? "SecondMatchGuy" : "ScoreboardGuy", accountId: "account.sg", kills: 2, damageDealt: 200, assists: 0, DBNOs: 0, headshotKills: 0, timeSurvived: 100, isFocal: true },
        ] }] },
        focalAccountId: "account.sg", rawMapName: "Baltic_Main", mapMax: 8160, duration: 100,
      },
    })
  );

  const Harness = () => {
    const navigate = useNavigate();
    return (
      <>
        {/* Carries the tab because the URL is what decides it: a link without
            one opens the replay, which is the right default for a bare link
            but would take this test off the tab it is about. */}
        <button onClick={() => navigate("/match/steam/m2/replay?accountId=account.me&tab=scoreboard")}>go-m2</button>
        <Routes>
          <Route path="/match/:platform/:matchId/replay" element={<MatchReplayPage />} />
        </Routes>
      </>
    );
  };

  render(
    <MemoryRouter initialEntries={["/match/steam/m1/replay?accountId=account.me"]}>
      <Harness />
    </MemoryRouter>
  );

  await screen.findByRole("img", { name: /erangel/i });
  fireEvent.click(screen.getByRole("tab", { name: "pages.match.tabScoreboard" }));
  expect(await screen.findByText("ScoreboardGuy")).toBeInTheDocument();

  fireEvent.click(screen.getByText("go-m2"));
  expect(await screen.findByText("SecondMatchGuy")).toBeInTheDocument();
});

test("shows the speed label and a reset-view control", async () => {
  renderAt("/match/steam/m1/replay");
  expect(await screen.findByRole("img", { name: /erangel/i })).toBeInTheDocument();
  expect(screen.getByText("pages.replay.speed")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "pages.replay.resetView" })).toBeInTheDocument();
});

test("Space does not toggle playback while a text input has focus", async () => {
  renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  const input = document.createElement("input");
  document.body.appendChild(input);
  input.focus();
  fireEvent.keyDown(input, { code: "Space" });
  expect(screen.getByText("pages.replay.play")).toBeInTheDocument();
  input.remove();
});

test("Space does not toggle playback while a non-replay tab is active", async () => {
  renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  fireEvent.click(screen.getByText("pages.match.tabScoreboard"));
  fireEvent.keyDown(window, { code: "Space" });
  fireEvent.click(screen.getByText("pages.match.tabReplay"));
  expect(await screen.findByText("pages.replay.play")).toBeInTheDocument();
});

test("scrubs against the in-game span, not the wall-clock duration", async () => {
  // duration is wall-clock seconds off the match record; endTime is the in-game
  // span. They differ by 5-19 s on every real match because the clocks drift,
  // and scrubbing on duration leaves the tail as dead air.
  getMatchReplay.mockResolvedValueOnce({
    data: {
      format: 2,
      matchId: "m1", rawMapName: "Baltic_Main", mapName: "Erangel", mapMax: 8160,
      duration: 100, endTime: 88,
      players: [{
        name: "Me", accountId: "account.me", teamId: 1,
        positions: { t: [0, 10], x: [10, 5], y: [20, -5], h: [100, 80], f: [0, 0] },
        deathTime: null, dropTime: null,
      }],
      kills: [], zones: [],
      shots: { t: [], a: [], v: [], ax: [], ay: [], vx: [], vy: [], dmg: [] },
    },
  });

  renderAt("/match/steam/m1/replay");
  await screen.findAllByText("Me");
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuemax", "88");
  // 88 s renders as 1:28, so the readout tracks the same span as the slider.
  expect(document.querySelector(".match-replay__time").textContent).toBe("00:00 / 01:28");
});

test("falls back to duration when a legacy payload carries no endTime", async () => {
  getMatchReplay.mockResolvedValueOnce({
    data: {
      matchId: "m1", rawMapName: "Baltic_Main", mapName: "Erangel", mapMax: 8160,
      duration: 100,
      players: [{
        name: "Me", accountId: "account.me", teamId: 1,
        positions: [{ t: 0, x: 10, y: 20 }, { t: 10, x: 15, y: 15 }],
        deathTime: null, dropTime: null,
      }],
      kills: [], zones: [],
    },
  });

  renderAt("/match/steam/m1/replay");
  await screen.findAllByText("Me");
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuemax", "100");
});

test("shortcuts work without first clicking the map", async () => {
  // The hint is printed page-wide, so the shortcuts have to be page-wide too:
  // they used to need focus on a div nothing ever focused, and entering
  // fullscreen or clicking a control silently disabled them.
  renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  const slider = screen.getByRole("slider");
  expect(slider).toHaveAttribute("aria-valuenow", "0");
  fireEvent.keyDown(window, { key: "ArrowRight", code: "ArrowRight" });
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "5");
  fireEvent.keyDown(window, { key: "ArrowLeft", code: "ArrowLeft", shiftKey: true });
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "0");
});

test("shortcuts stay out of the way of typing and of chords", async () => {
  renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  const input = document.createElement("input");
  document.body.appendChild(input);
  fireEvent.keyDown(input, { key: "ArrowRight", code: "ArrowRight" });
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "0");
  fireEvent.keyDown(window, { key: "ArrowRight", code: "ArrowRight", ctrlKey: true });
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "0");
  input.remove();
});

test("every shortcut the hint promises actually works", async () => {
  renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  const at = () => Number(screen.getByRole("slider").getAttribute("aria-valuenow"));

  fireEvent.keyDown(window, { key: "ArrowRight", code: "ArrowRight", shiftKey: true });
  expect(at()).toBe(30);
  fireEvent.keyDown(window, { key: ".", code: "Period" });
  expect(at()).toBe(40);
  fireEvent.keyDown(window, { key: ",", code: "Comma" });
  expect(at()).toBe(30);
  // Clamps at both ends rather than running negative or past the end.
  fireEvent.keyDown(window, { key: "ArrowLeft", code: "ArrowLeft", shiftKey: true });
  expect(at()).toBe(0);
  fireEvent.keyDown(window, { key: "ArrowLeft", code: "ArrowLeft" });
  expect(at()).toBe(0);
});

test("digit keys move the speed control the user can see", async () => {
  renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  // Physical key: on the Ukrainian layout e.key would be a Cyrillic letter.
  fireEvent.keyDown(window, { key: "й", code: "Digit3" });
  expect(document.querySelector(".ant-segmented-item-selected").textContent).toBe("8×");
});

test("Space plays and pauses", async () => {
  renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  const label = () => document.querySelector(".match-replay__controls .ant-btn").textContent;
  const before = label();
  fireEvent.keyDown(window, { key: " ", code: "Space" });
  expect(label()).not.toBe(before);
});

test("the searched player is selected as soon as the replay loads", async () => {
  // You arrive here from your own profile, so the one player you are certainly
  // interested in is yourself. Leaving nothing selected made the viewer hunt
  // for their own dot among sixty.
  renderAt("/match/steam/m1/replay?accountId=account.me");
  await screen.findByRole("img", { name: /erangel/i });
  const row = document.querySelector(".replay-roster__row.is-selected");
  expect(row).not.toBeNull();
  expect(row.getAttribute("data-account")).toBe("account.me");
});

test("selecting someone else, then deselecting, does not snap back to the focal player", async () => {
  // The default is a starting point, not a floor: re-clicking a row has always
  // meant "select nobody" and must keep meaning it.
  renderAt("/match/steam/m1/replay?accountId=account.me");
  await screen.findByRole("img", { name: /erangel/i });
  const mine = document.querySelector('.replay-roster__row[data-account="account.me"]');
  fireEvent.click(mine);
  expect(document.querySelector(".replay-roster__row.is-selected")).toBeNull();
});

test("a re-render from above does not tear the map down", async () => {
  // The real mechanism behind "the map resets to reset view on its own":
  // react-switch-lang's translate HOC builds a fresh `t` on every render
  // (its index.js:150) and re-renders whenever anything above it does. With
  // `t` in the fetch effect's deps, that re-ran the fetch; "start" set
  // loading, loading short-circuited the whole tab tree, and ReplayStage was
  // unmounted and rebuilt with a fresh camera -- throwing away the zoom the
  // viewer had set up, with no input from them at all.
  let bump;
  const Parent = () => {
    const [, setN] = React.useState(0);
    bump = () => setN((n) => n + 1);
    return (
      <MemoryRouter initialEntries={["/match/steam/m1/replay"]}>
        <Routes>
          <Route path="/match/:platform/:matchId/replay" element={<MatchReplayPage />} />
        </Routes>
      </MemoryRouter>
    );
  };
  render(<Parent />);
  const canvas = await screen.findByRole("img", { name: /erangel/i });
  getMatchReplay.mockClear();

  await act(async () => { bump(); });

  // Same DOM node: the stage was never unmounted, so its camera survived.
  expect(screen.getByRole("img", { name: /erangel/i })).toBe(canvas);
  expect(getMatchReplay).not.toHaveBeenCalled();
});

test("a reload of the same match keeps the map on screen", async () => {
  // Defence in depth for the same failure. Even if something does re-trigger
  // the fetch, the loading state must not blank a replay we already have.
  renderAt("/match/steam/m1/replay");
  const canvas = await screen.findByRole("img", { name: /erangel/i });
  fireEvent.keyDown(window, { key: "ArrowRight", code: "ArrowRight" });
  expect(screen.getByRole("img", { name: /erangel/i })).toBe(canvas);
});

test("the replay tab reserves the 16:9 stage while telemetry decodes", async () => {
  // The loader was a 120px bar where a full-width 16:9 stage plus controls plus
  // the roster were about to appear, so the tab jumped by most of a screen.
  getMatchReplay.mockReturnValueOnce(new Promise(() => {}));
  const { container } = renderAt("/match/steam/m1/replay");

  const status = await screen.findByRole("status");
  expect(status).toHaveTextContent("pages.replay.loading");
  expect(container.querySelector(".replay-stage .skeleton.replay-stage__layer")).not.toBeNull();
  expect(container.querySelector(".match-replay__controls")).not.toBeNull();
  expect(container.querySelector(".replay-roster__teams")).not.toBeNull();
});

const replayPayload = (extra = {}) => ({
  data: {
    matchId: "m1", rawMapName: "Baltic_Main", mapName: "Erangel", mapMax: 8160, duration: 100,
    focalAccountId: "account.me", focalTeamId: 1, totalPlayers: 1, totalTeams: 1,
    players: [{ name: "Me", accountId: "account.me", teamId: 1, isFocal: true, positions: [{ t: 0, x: 10, y: 10 }], deathTime: null, dropTime: null }],
    kills: [],
    zones: [{ t: 0, bx: 0, by: 0, br: 100, wx: 0, wy: 0, wr: 100, phase: 1 }],
    ...extra,
  },
});

test("names the server region and the weather under the title", async () => {
  getMatchReplay.mockResolvedValueOnce(replayPayload({ region: "eu", weather: "Clear" }));
  const { container } = renderAt("/match/steam/m1/replay");

  await screen.findByRole("img", { name: /erangel/i });
  // The labels go through t(), a passthrough in this suite, so the values are
  // what this asserts on.
  const meta = container.querySelector(".match-replay__meta");
  expect(meta.textContent).toContain("EU");
  expect(meta.textContent).toContain("Clear");
});

test("keeps the meta line present but empty when telemetry names neither", async () => {
  // Reserved either way: a line that arrives with the data would push the tabs
  // down on every match.
  getMatchReplay.mockResolvedValueOnce(replayPayload());
  const { container } = renderAt("/match/steam/m1/replay");

  await screen.findByRole("img", { name: /erangel/i });
  const meta = container.querySelector(".match-replay__meta");
  expect(meta).not.toBeNull();
  expect(meta.textContent).toBe("");
});

test("shows the weather alone when the match id carries no region", async () => {
  getMatchReplay.mockResolvedValueOnce(replayPayload({ region: null, weather: "Overcast" }));
  const { container } = renderAt("/match/steam/m1/replay");

  await screen.findByRole("img", { name: /erangel/i });
  const meta = container.querySelector(".match-replay__meta");
  expect(meta.textContent).toContain("Overcast");
  expect(meta.textContent).not.toContain("·");
});

test("the scoreboard tab reserves the team table while it loads", async () => {
  getMatchScoreboard.mockReturnValueOnce(new Promise(() => {}));
  const { container } = renderAt("/match/steam/m1/replay?accountId=account.me&tab=scoreboard");

  await screen.findByRole("status");
  const rows = container.querySelectorAll(".match-scoreboard__team .match-scoreboard__row");
  expect(rows.length).toBeGreaterThan(0);
  // Seven columns, same as the real row grid.
  rows.forEach((row) => expect(row.children).toHaveLength(7));
});

test("each analysis tab gets a placeholder shaped like its own content", async () => {
  // One shared six-dash stack could only ever match one of four tabs; the kills
  // tab in particular opens with a square map.
  getMatchAnalysis.mockReturnValue(new Promise(() => {}));
  const { container } = renderAt("/match/steam/m1/replay?accountId=account.me&tab=kills");
  await screen.findByRole("status");
  expect(container.querySelector(".kill-map .map-stage")).not.toBeNull();
  getMatchAnalysis.mockReset();
});

// --- what the lobby threw ---------------------------------------------------

const replayWith = (extra) => ({
  data: {
    matchId: "m1", rawMapName: "Baltic_Main", mapName: "Erangel", mapMax: 8160, duration: 100,
    focalAccountId: "account.me", focalTeamId: 1, totalPlayers: 1, totalTeams: 1,
    players: [{ name: "Me", accountId: "account.me", teamId: 1, isFocal: true, positions: [{ t: 0, x: 10, y: 10 }], deathTime: null, dropTime: null }],
    kills: [],
    zones: [{ t: 0, bx: 0, by: 0, br: 100, wx: 0, wy: 0, wr: 100, phase: 1 }],
    ...extra,
  },
});

test("the lobby utility counters are gone from the replay pane", async () => {
  // They moved to the Damage tab as the focal player's own numbers. The payload
  // still carries throwKinds because the map layer needs it, so this is the pin
  // that stops the old block quietly coming back.
  getMatchReplay.mockResolvedValueOnce(replayWith({
    throws: { t: [10], k: [0], ax: [100], ay: [100], vx: [null], vy: [null] },
    throwKinds: [{ name: "Frag Grenade", damaging: true, thrown: 11, damage: 80 }],
  }));
  const { container } = renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });

  expect(container.querySelector(".match-replay__utility")).toBeNull();
  expect(screen.queryByText("Frag Grenade")).not.toBeInTheDocument();
  // The layer toggle stays -- only the counters left. It lives in the popover
  // now, so it has to be opened before the label exists in the DOM.
  fireEvent.click(screen.getByText("pages.replay.layers"));
  expect(await screen.findByText("pages.replay.layerThrowables")).toBeInTheDocument();
});

test("the loadout tab is offered and opens from the url", async () => {
  const { container } = renderAtWithUrl("/match/steam/m1/replay?tab=loadout");
  await screen.findByText("pages.match.tabLoadout");
  expect(container.querySelector('[data-testid="url"]').textContent).toContain("tab=loadout");
});


// --- the layers popover ----------------------------------------------------

const openLayers = async () => {
  fireEvent.click(screen.getByText("pages.replay.layers"));
  return screen.findByText("pages.replay.layerShots");
};

test("layers and the legend are behind one trigger rather than two page rows", async () => {
  // Before this they stacked 8 buttons and 14 legend items above the roster --
  // 30 elements of chrome measured in 107 px.
  const { container } = renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });

  expect(container.querySelector(".match-replay__layers")).toBeNull();
  expect(container.querySelector(".match-replay__legend")).toBeNull();
  expect(screen.getByText("pages.replay.layers")).toBeInTheDocument();
  expect(screen.queryByText("pages.replay.layerShots")).not.toBeInTheDocument();
  expect(screen.queryByText("pages.replay.legendFocal")).not.toBeInTheDocument();
});

test("opening the trigger reveals every toggle and the legend", async () => {
  renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  // Absent first, or this test would pass against the old always-on rows.
  expect(screen.queryByText("pages.replay.layerThrowables")).not.toBeInTheDocument();
  await openLayers();

  // All eight toggles, and the legend in the same panel.
  expect(screen.getByText("pages.replay.layerThrowables")).toBeInTheDocument();
  expect(screen.getByText("pages.replay.layerDamage")).toBeInTheDocument();
  expect(screen.getByText("pages.replay.legendFocal")).toBeInTheDocument();
  expect(screen.getByText("pages.replay.legendThrowHit")).toBeInTheDocument();
});

test("a toggle inside the popover still persists", async () => {
  renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  // Same guard: the toggle must be reachable only through the trigger.
  expect(screen.queryByText("pages.replay.layerDamage")).not.toBeInTheDocument();
  await openLayers();

  const before = JSON.parse(localStorage.getItem("replayLayers") || "{}").damage;
  fireEvent.click(screen.getByText("pages.replay.layerDamage"));
  const after = JSON.parse(localStorage.getItem("replayLayers")).damage;
  expect(after).toBe(!(before ?? true));
});

test("the trigger says how many layers are on, but only when one is off", async () => {
  // Hidden toggles must not hide the fact that something was turned off, or a
  // blank map reads as a bug.
  //
  // Asserted on the element, not the copy: in a page test `t` is the real
  // translate HOC with no language loaded, so it returns the bare key and drops
  // the interpolated values entirely.
  const allOn = {
    shots: true, landings: true, flight: true, packages: true,
    specialZones: true, healthArcs: true, damage: true, throwables: true,
  };
  localStorage.setItem("replayLayers", JSON.stringify(allOn));
  const first = renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  expect(first.container.querySelector(".match-replay__layers-count")).toBeNull();
  first.unmount();

  localStorage.setItem("replayLayers", JSON.stringify({ ...allOn, shots: false }));
  const second = renderAt("/match/steam/m1/replay");
  await screen.findByRole("img", { name: /erangel/i });
  expect(second.container.querySelector(".match-replay__layers-count")).not.toBeNull();
});
