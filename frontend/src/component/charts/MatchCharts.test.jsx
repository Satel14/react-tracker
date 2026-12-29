import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { setTranslations, setDefaultLanguage, setLanguage, translate } from "react-switch-lang";
import en from "../../Language/en.json";
import ua from "../../Language/ua.json";
import { MapPerformanceChart, ModesRadarChart } from "./MatchCharts";

// jsdom has no layout; give the real Recharts components a fixed viewport.
vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    ResponsiveContainer: ({ children, height }) => (
      <actual.ResponsiveContainer width={600} height={height}>
        {children}
      </actual.ResponsiveContainer>
    ),
  };
});

const TranslatedRadarChart = translate(ModesRadarChart);
const TranslatedMapChart = translate(MapPerformanceChart);

// PUBG can leave the place out. Counted as a match all the same, it made the
// average look better than any place the player took.
test("the average place on a map counts only matches with a place", async () => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  const match = (mapName, placement) => ({ mapName, placement, kills: 2, isWin: false });
  const { container } = render(
    <TranslatedMapChart items={[match("Erangel", 10), match("Erangel", 20), match("Erangel", null), match("Haven", null)]} />
  );
  const chart = container.querySelector(".recharts-wrapper");
  chart.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 120 });
  Object.defineProperty(chart, "offsetWidth", { value: 600 });
  Object.defineProperty(chart, "offsetHeight", { value: 120 });
  const tooltip = container.querySelector(".recharts-tooltip-wrapper");

  // One bar per map, the most played on top.
  fireEvent.mouseMove(chart, { clientX: 300, clientY: 25 });
  await waitFor(() => expect(tooltip).toHaveTextContent("Erangel"));
  expect(tooltip).toHaveTextContent("Matches: 3");
  expect(tooltip).toHaveTextContent("Avg placement: #15");

  fireEvent.mouseMove(chart, { clientX: 300, clientY: 70 });
  await waitFor(() => expect(tooltip).toHaveTextContent("Haven"));
  expect(tooltip).toHaveTextContent("Avg placement: —");
  expect(tooltip).not.toHaveTextContent("#0");
});

test("switches radar labels and hovered mode values to Ukrainian with the real dictionaries", async () => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  const modes = {
    solo: { stats: { matchesPlayed: { value: 5 }, kd: { value: 1.5 } } },
    duo: { stats: { matchesPlayed: { value: 8 }, kd: { value: 2 } } },
    squad: { stats: { matchesPlayed: { value: 10 }, kd: { value: 3.25 } } },
  };
  const { container } = render(<TranslatedRadarChart modes={modes} />);
  const legendLabels = () => [...container.querySelectorAll(".recharts-legend-item-text")].map((node) => node.textContent);
  const axisLabels = () => [...container.querySelectorAll(".recharts-polar-angle-axis-tick-value")].map((node) => node.textContent);

  expect(legendLabels().sort()).toEqual(["Duo", "Solo", "Squad"]);
  expect(axisLabels()).toEqual(["K/D", "Win %", "Avg DMG", "Top 10 %", "Kills/Match"]);

  const chart = container.querySelector(".recharts-wrapper");
  chart.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 300 });
  Object.defineProperty(chart, "offsetWidth", { value: 600 });
  Object.defineProperty(chart, "offsetHeight", { value: 300 });
  fireEvent.mouseMove(chart, { clientX: 300, clientY: 65 });
  const tooltip = container.querySelector(".recharts-tooltip-wrapper");
  await waitFor(() => expect(tooltip).toHaveTextContent("Solo: 1.5"));

  act(() => setLanguage("ua"));

  expect(legendLabels().sort()).toEqual(["Дуо", "Сквад", "Соло"]);
  expect(axisLabels()).toEqual(["K/D", "Перемоги, %", "Сер. шкода", "Топ-10, %", "Вбивства/матч"]);
  expect(screen.queryByText("Kills/Match")).not.toBeInTheDocument();
  fireEvent.mouseMove(chart, { clientX: 300, clientY: 65 });
  await waitFor(() => {
    expect(tooltip).toBeVisible();
    expect(tooltip).toHaveTextContent("Соло: 1.5");
    expect(tooltip).toHaveTextContent("Дуо: 2");
    expect(tooltip).toHaveTextContent("Сквад: 3.25");
  });
});
