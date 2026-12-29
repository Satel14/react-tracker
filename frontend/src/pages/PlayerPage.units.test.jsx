import { screen, waitFor } from "@testing-library/react";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import {
  browserStubs, extrasOf, found, matchOf, openProfile, openTab, pane, profileOf, reply, seasonOf, stat, stubApi, weaponOf,
} from "./PlayerPage.harness";

vi.mock("../component/Notification", () => ({ default: vi.fn() }));
vi.mock("./MapsTab", () => ({ default: () => null }));

afterEach(() => setDefaultLanguage("en"));

// The server writes its texts in English: 562h, 28m 10s, 707m, 749.6 km.
test("no English unit is left on a Ukrainian profile", async () => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage("ua");
  browserStubs();
  const stats = {
    matchesPlayed: stat(70), wins: stat(5), kills: stat(120), kd: stat(2.1), timePlayed: stat(562, "562h"),
    longestKill: stat(707, "707m"), longestSurvival: stat(1950, "0h 32m"),
    distanceOnFoot: stat(749600, "749.6 km"), distanceByVehicle: stat(648000, "648.0 km"), distanceSwum: stat(312, "312 m"),
  };
  const season = seasonOf(undefined, { stats, breakdown: { normal: { ...stats, bestGameKills: stat(11) }, ranked: stats }, modes: { squad: { stats } } });
  stubApi({
    rank: () => found(profileOf("PlayerA", {
      segments: [{ stats }], modes: { squad: { stats } }, season,
      matches: { summary: { total: 1 }, items: [matchOf("m-1")] },
    })),
    extras: () => reply({ status: 200, data: extrasOf({ weaponMastery: [weaponOf("M416", { longestKill: 266 })] }) }),
    reports: () => reply({
      status: 200,
      data: { summary: {}, encounters: [{ id: "e-1", type: "kill", killer: "PlayerA", victim: "Someone", mode: "squad", map: "Erangel", distance: 120, links: {} }] },
    }),
  });

  await openProfile();
  const seen = [];
  const look = async (tab, expected) => {
    if (tab) openTab(tab);
    await waitFor(() => expect(pane().textContent.replaceAll("\u00a0", " ")).toContain(expected));
    seen.push(...pane().textContent.matchAll(/\d ?(?:km|m|h|s)(?!\p{L})/gu));
  };
  await look(null, "562 год");
  await look(ua.pages.player.tabs.season, "749,6 км");
  await look(ua.pages.player.stats.matchesPlayed, "28 хв 10 с");
  await look(ua.pages.weapons.tab, "266 м");
  await look(ua.pages.player.tabs.reports, "120 м");
  expect(seen.map(([text]) => text)).toEqual([]);
  expect(screen.queryByText(/undefined/)).not.toBeInTheDocument();
});
