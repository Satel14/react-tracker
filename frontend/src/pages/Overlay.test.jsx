import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Overlay from "./Overlay";
import en from "../Language/en.json";

const getPlayerData = vi.fn();

vi.mock("../api/player", () => ({
  getPlayerData: (...args) => getPlayerData(...args),
}));

beforeEach(() => {
  getPlayerData.mockReset();
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }));
});

const samplePlayerData = {
  data: {
    platformInfo: {
      platformUserHandle: "TestPlayer",
    },
    season: {
      rankedInfo: {
        label: "Gold III",
        currentRankPoint: 2500,
      },
    },
    segments: [
      {
        stats: {
          kd: { displayValue: "1.50" },
          wlPercentage: { displayValue: "25%" },
          avgDamage: { displayValue: "125" },
          matchesPlayed: { displayValue: "42" },
        },
      },
    ],
    matches: {
      items: [],
    },
  },
};

const renderPage = (initialEntries = ["/overlay/pc/game123"]) =>
  render(
    <MemoryRouter initialEntries={initialEntries}>
      <Overlay />
    </MemoryRouter>
  );

test("renders loading state initially and player stats after fetch", async () => {
  getPlayerData.mockResolvedValue(samplePlayerData);
  renderPage();

  expect(screen.getByText(en.pages.overlay.loading)).toBeInTheDocument();

  await waitFor(() => {
    expect(screen.getByText("1.50")).toBeInTheDocument();
  });
  expect(screen.getByText("25%")).toBeInTheDocument();
  expect(screen.getByText("125")).toBeInTheDocument();
  expect(screen.getByText("42")).toBeInTheDocument();
});

test("renders error state when the player is not found", async () => {
  getPlayerData.mockResolvedValue({ status: 200, message: "Player not found" });
  renderPage();

  await waitFor(() => {
    expect(screen.getByText(en.pages.overlay.errorNoPlayer)).toBeInTheDocument();
  });
});

test("omits unknown RP while preserving the reported rank", async () => {
  getPlayerData.mockResolvedValue({ data: {
    ...samplePlayerData.data,
    season: { rankedInfo: { label: "Gold III", currentRankPoint: null } },
  } });
  renderPage();

  expect(await screen.findByText("Gold III")).toBeInTheDocument();
  expect(screen.queryByText(/0 RP/)).not.toBeInTheDocument();
});

test("displays a reported zero RP", async () => {
  getPlayerData.mockResolvedValue({ data: {
    ...samplePlayerData.data,
    season: { rankedInfo: { label: "Bronze V", currentRankPoint: 0 } },
  } });
  renderPage();

  expect(await screen.findByText("Bronze V - 0 RP")).toBeInTheDocument();
});

test("uses fallback values when stat displayValues are missing", async () => {
  const dataWithMissingStats = {
    data: {
      platformInfo: { platformUserHandle: "TestPlayer" },
      season: { rankedInfo: { label: "Unranked" } },
      segments: [{ stats: {} }],
      matches: { items: [] },
    },
  };
  getPlayerData.mockResolvedValue(dataWithMissingStats);
  renderPage();

  await waitFor(() => {
    const zeros = screen.getAllByText("0");
    expect(zeros.length).toBeGreaterThan(0);
  });
});


test.each(["Infinity", "1e309", "2147484"])("invalid refresh=%s cannot trigger a rapid polling loop", async (refresh) => {
  vi.useFakeTimers();
  getPlayerData.mockResolvedValue(samplePlayerData);
  let unmount;
  try {
    await act(async () => { ({ unmount } = renderPage([`/overlay/pc/game123?refresh=${refresh}`])); });
    expect(getPlayerData).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(getPlayerData).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(59000); });
    expect(getPlayerData).toHaveBeenCalledTimes(2);
  } finally {
    unmount?.();
    vi.useRealTimers();
  }
});
