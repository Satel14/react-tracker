import React, { useState } from "react";
import { act, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import CombatTimeline from "./CombatTimeline";
import DamageBreakdown from "./DamageBreakdown";
import KillsPane from "./KillsPane";
import LoadoutPanel from "./LoadoutPanel";
import MatchScoreboard from "./MatchScoreboard";

const bucket = { HeadShot: 0, TorsoShot: 1, ArmShot: 0, LegShot: 0, PelvisShot: 0, total: 1 };

const PANES = [
  ["MatchScoreboard", MatchScoreboard, { platform: "steam", scoreboard: { teams: [{ rank: 1, teamId: 1, players: [{ name: "Me", accountId: "account.me" }] }] } }],
  ["KillsPane", KillsPane, { platform: "steam", rawMapName: "Baltic_Main", duration: 100, kills: [{ t: 1, killerName: "Me", victimName: "Foe", weapon: "M416", kx: 1, ky: 1, vx: 2, vy: 2 }] }],
  ["DamageBreakdown", DamageBreakdown, { focalPresent: true, damage: { dealt: bucket, taken: bucket, dealtByWeapon: [], headshotDamagePct: 0 } }],
  ["CombatTimeline", CombatTimeline, { focalPresent: true, timeline: { events: [], accuracy: [], thirdParties: [] } }],
  ["LoadoutPanel", LoadoutPanel, { focalPresent: true, loadout: { cutoff: "death", weapons: [{ key: "w", name: "M416", attachments: [] }], armour: [], lootedFrom: [] } }],
];

// The page renders ten times a second while the replay plays, and a tab that was
// opened once stays mounted behind it.
it.each(PANES)("%s sits still while the page around it renders", (_name, Pane, props) => {
  const t = vi.fn((key) => key);
  let tick;
  const Page = () => {
    const [, setN] = useState(0);
    tick = () => setN((n) => n + 1);
    return <Pane {...props} t={t} />;
  };
  render(<MemoryRouter><Page /></MemoryRouter>);
  expect(t).toHaveBeenCalled();
  t.mockClear();

  act(() => { tick(); });
  expect(t).not.toHaveBeenCalled();
});
