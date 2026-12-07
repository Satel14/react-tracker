import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { setTranslations, setDefaultLanguage, setLanguage, translate } from "react-switch-lang";
import en from "../../Language/en.json";
import ua from "../../Language/ua.json";
import { ModesRadarChart } from "./MatchCharts";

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
