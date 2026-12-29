import React, { useMemo } from "react";
// oxlint-disable-next-line react-doctor/prefer-dynamic-import
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { getCurrentLocale } from "../../helpers/locale";

const COLORS = {
  kills: "#78f7a8",
  damage: "#fde82b",
  killsMa: "rgba(120, 247, 168, 0.55)",
  damageMa: "rgba(253, 232, 43, 0.55)",
  grid: "rgba(255, 255, 255, 0.08)",
  axis: "#9fa3bf",
  win: "#fde82b",
  top5: "#f5b455",
  top10: "#78f7a8",
  top25: "#5ab4ff",
  rest: "#9fa3bf",
};

const TOOLTIP_STYLE = {
  background: "rgba(8, 14, 26, 0.95)",
  border: "1px solid rgba(120, 247, 168, 0.32)",
  borderRadius: 8,
  padding: "8px 10px",
  color: "#fff",
  fontSize: 12,
  lineHeight: 1.4,
};

const PLACEMENT_BUCKETS = [
  { key: "win", labelKey: "pages.player.charts.buckets.win", test: (p) => p === 1, color: COLORS.win },
  { key: "top5", labelKey: "pages.player.charts.buckets.top5", test: (p) => p > 1 && p <= 5, color: COLORS.top5 },
  { key: "top10", labelKey: "pages.player.charts.buckets.top10", test: (p) => p > 5 && p <= 10, color: COLORS.top10 },
  { key: "top25", labelKey: "pages.player.charts.buckets.top25", test: (p) => p > 10 && p <= 25, color: COLORS.top25 },
  { key: "rest", label: ">25", test: (p) => p > 25, color: COLORS.rest },
];

const translateModeLabel = (label, t) => {
  if (label === "Unknown") return t("pages.player.common.unknown");
  return label.replace(/\b(solo|duo|squad)\b/gi, (mode) => {
    const translated = t(`pages.player.modes.${mode.toLowerCase()}`);
    return translated.toLowerCase() === mode.toLowerCase() ? mode : translated;
  });
};

const translateMapName = (name, t) =>
  !name || name === "Unknown" ? t("pages.player.common.unknown") : name;

const movingAverage = (values, window = 3) => {
  if (!values.length) return [];
  return values.map((_, index) => {
    const start = Math.max(0, index - window + 1);
    const slice = values.slice(start, index + 1);
    const sum = slice.reduce((acc, v) => acc + v, 0);
    return Number((sum / slice.length).toFixed(2));
  });
};

const formatMatchLabel = (createdAt, fallbackIndex, locale) => {
  if (!createdAt) return `#${fallbackIndex + 1}`;
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return `#${fallbackIndex + 1}`;
  return d.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const TrendTooltip = ({ active, payload, label, t }) => {
  if (!active || !payload || !payload.length) return null;
  const point = payload[0]?.payload;
  if (!point) return null;
  return (
    <div style={TOOLTIP_STYLE}>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>{label}</div>
      <div>{point.mapName} - {point.gameModeLabel}</div>
      <div>{t("pages.player.charts.placement")}: <strong>#{point.placement || "-"}</strong></div>
      <div>{t("pages.player.stats.kills")}: <strong style={{ color: COLORS.kills }}>{point.kills}</strong></div>
      <div>{t("pages.player.stats.damage")}: <strong style={{ color: COLORS.damage }}>{point.damage}</strong></div>
    </div>
  );
};

const PlacementTooltip = ({ active, payload, t }) => {
  if (!active || !payload || !payload.length) return null;
  const item = payload[0]?.payload;
  if (!item) return null;
  return (
    <div style={TOOLTIP_STYLE}>
      <div style={{ fontWeight: 600 }}>{item.label}</div>
      <div>{t("pages.player.stats.matchesPlayed")}: <strong>{item.count}</strong></div>
    </div>
  );
};

const MapTooltip = ({ active, payload, t }) => {
  if (!active || !payload || !payload.length) return null;
  const item = payload[0]?.payload;
  if (!item) return null;
  return (
    <div style={TOOLTIP_STYLE}>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>{item.mapName}</div>
      <div>{t("pages.player.stats.matchesPlayed")}: <strong>{item.matches}</strong></div>
      <div>{t("pages.player.charts.avgPlacement")}: <strong>{item.avgPlacement === null ? "—" : `#${item.avgPlacement}`}</strong></div>
      <div>{t("pages.player.charts.avgKills")}: <strong>{item.avgKills}</strong></div>
      <div>{t("pages.player.stats.wins")}: <strong>{item.wins}</strong></div>
    </div>
  );
};

export const PerformanceTrendChart = ({ items, t }) => {
  const locale = getCurrentLocale();
  const data = useMemo(() => {
    if (!Array.isArray(items) || items.length < 2) return [];
    const ordered = items
      .slice()
      .sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0));
    const killsSeries = ordered.map((m) => Number(m.kills) || 0);
    const damageSeries = ordered.map((m) => Number(m.damage) || 0);
    const killsMa = movingAverage(killsSeries);
    const damageMa = movingAverage(damageSeries);

    return ordered.map((m, index) => ({
      label: formatMatchLabel(m.createdAt, index, locale),
      kills: killsSeries[index],
      damage: damageSeries[index],
      killsMa: killsMa[index],
      damageMa: damageMa[index],
      mapName: translateMapName(m.mapName, t),
      gameModeLabel: translateModeLabel(m.gameModeLabel || m.gameMode || "", t),
      placement: m.placement,
    }));
  }, [items, locale, t]);

  if (data.length < 2) {
    return <div className="player-chart-empty">{t("pages.player.charts.emptyTrend")}</div>;
  }

  return (
    <div className="match-chart match-chart--trend">
      <ResponsiveContainer width="100%" height={220}>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: -12 }}>
          <CartesianGrid stroke={COLORS.grid} strokeDasharray="3 3" />
          <XAxis dataKey="label" stroke={COLORS.axis} tick={{ fontSize: 10 }} />
          <YAxis yAxisId="left" stroke={COLORS.kills} tick={{ fontSize: 10 }} width={28} />
          <YAxis yAxisId="right" orientation="right" stroke={COLORS.damage} tick={{ fontSize: 10 }} width={36} />
          <Tooltip content={<TrendTooltip t={t} />} cursor={{ stroke: "rgba(255,255,255,0.18)" }} />
          <Line
            yAxisId="left"
            type="monotone"
            dataKey="kills"
            name={t("pages.player.stats.kills")}
            stroke={COLORS.kills}
            strokeWidth={2.5}
            dot={{ r: 3, fill: COLORS.kills }}
            activeDot={{ r: 5 }}
            isAnimationActive={false}
          />
          <Line
            yAxisId="right"
            type="monotone"
            dataKey="damage"
            name={t("pages.player.stats.damage")}
            stroke={COLORS.damage}
            strokeWidth={2.5}
            dot={{ r: 3, fill: COLORS.damage }}
            activeDot={{ r: 5 }}
            isAnimationActive={false}
          />
          <Line
            yAxisId="left"
            type="monotone"
            dataKey="killsMa"
            name={t("pages.player.charts.killsMovingAverage")}
            stroke={COLORS.killsMa}
            strokeWidth={1.5}
            strokeDasharray="4 4"
            dot={false}
            isAnimationActive={false}
          />
          <Line
            yAxisId="right"
            type="monotone"
            dataKey="damageMa"
            name={t("pages.player.charts.damageMovingAverage")}
            stroke={COLORS.damageMa}
            strokeWidth={1.5}
            strokeDasharray="4 4"
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
      <div className="match-chart__legend">
        <span><i style={{ background: COLORS.kills }} /> {t("pages.player.stats.kills")}</span>
        <span><i style={{ background: COLORS.damage }} /> {t("pages.player.stats.damage")}</span>
        <span><i style={{ background: COLORS.killsMa }} /> {t("pages.player.charts.killsMovingAverage")}</span>
        <span><i style={{ background: COLORS.damageMa }} /> {t("pages.player.charts.damageMovingAverage")}</span>
      </div>
    </div>
  );
};

export const PlacementDistributionChart = ({ items, t }) => {
  const data = useMemo(() => {
    if (!Array.isArray(items) || !items.length) return [];
    const counts = PLACEMENT_BUCKETS.map((bucket) => ({
      key: bucket.key,
      label: bucket.labelKey ? t(bucket.labelKey) : bucket.label,
      color: bucket.color,
      count: 0,
    }));
    items.forEach((m) => {
      const placement = Number(m.placement);
      if (!Number.isFinite(placement) || placement <= 0) return;
      const idx = PLACEMENT_BUCKETS.findIndex((b) => b.test(placement));
      if (idx >= 0) counts[idx].count += 1;
    });
    return counts;
  }, [items, t]);

  const total = data.reduce((sum, item) => sum + item.count, 0);
  if (!total) {
    return <div className="player-chart-empty">{t("pages.player.charts.emptyPlacements")}</div>;
  }

  return (
    <div className="match-chart match-chart--placement">
      <ResponsiveContainer width="100%" height={200}>
        <BarChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: -16 }}>
          <CartesianGrid stroke={COLORS.grid} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" stroke={COLORS.axis} tick={{ fontSize: 11 }} />
          <YAxis stroke={COLORS.axis} tick={{ fontSize: 10 }} allowDecimals={false} width={28} />
          <Tooltip content={<PlacementTooltip t={t} />} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
          <Bar dataKey="count" name={t("pages.player.stats.matchesPlayed")} radius={[6, 6, 0, 0]} isAnimationActive={false}>
            {data.map((entry) => (
              <Cell key={entry.key} fill={entry.color} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};

const MODE_COLORS = {
  solo: "#78f7a8",
  duo: "#fde82b",
  squad: "#5ab4ff",
};

const MODE_LABELS = {
  solo: "pages.player.modes.solo",
  duo: "pages.player.modes.duo",
  squad: "pages.player.modes.squad",
};

const RADAR_AXES = [
  { key: "kd", labelKey: "pages.player.charts.kd", max: 5 },
  { key: "wlPercentage", labelKey: "pages.player.stats.wlPercentage", max: 30 },
  { key: "avgDamage", labelKey: "pages.player.charts.avgDmg", max: 500 },
  { key: "top10Rate", labelKey: "pages.player.stats.top10Rate", max: 60 },
  { key: "killsPerMatch", labelKey: "pages.player.charts.killsPerMatch", max: 5 },
];

const readModeStat = (modes, modeKey, statKey) => {
  const raw = modes?.[modeKey]?.stats?.[statKey]?.value;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : 0;
};

const ModesTooltip = ({ active, payload, label, t }) => {
  if (!active || !payload || !payload.length) return null;
  return (
    <div style={TOOLTIP_STYLE}>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>{label}</div>
      {payload.map((entry) => {
        const raw = entry.payload?.[`${entry.dataKey}__raw`];
        return (
          <div key={entry.dataKey} style={{ color: entry.color }}>
            {MODE_LABELS[entry.dataKey] ? t(MODE_LABELS[entry.dataKey]) : entry.dataKey}:{" "}
            <strong>{raw !== undefined ? raw : entry.value}</strong>
          </div>
        );
      })}
    </div>
  );
};

export const ModesRadarChart = ({ modes, t }) => {
  const { activeModes, data } = useMemo(() => {
    const modeKeys = Object.keys(MODE_LABELS).filter(
      (key) => Number(modes?.[key]?.stats?.matchesPlayed?.value || 0) > 0
    );

    if (!modeKeys.length) {
      return { activeModes: [], data: [] };
    }

    const points = RADAR_AXES.map((axis) => {
      const point = { axis: t(axis.labelKey) };
      modeKeys.forEach((modeKey) => {
        const raw = readModeStat(modes, modeKey, axis.key);
        const normalized = Math.max(0, Math.min(100, (raw / axis.max) * 100));
        point[modeKey] = Number(normalized.toFixed(1));
        point[`${modeKey}__raw`] = Number.isInteger(raw) ? raw : Number(raw.toFixed(2));
      });
      return point;
    });

    return { activeModes: modeKeys, data: points };
  }, [modes, t]);

  if (!activeModes.length) {
    return <div className="player-chart-empty">{t("pages.player.empty.modes")}</div>;
  }

  return (
    <div className="match-chart match-chart--modes-radar">
      <ResponsiveContainer width="100%" height={300}>
        <RadarChart data={data} outerRadius="78%">
          <PolarGrid stroke={COLORS.grid} />
          <PolarAngleAxis dataKey="axis" tick={{ fill: COLORS.axis, fontSize: 11 }} />
          <PolarRadiusAxis angle={90} domain={[0, 100]} tick={false} stroke={COLORS.grid} />
          {activeModes.map((modeKey) => (
            <Radar
              key={modeKey}
              name={t(MODE_LABELS[modeKey])}
              dataKey={modeKey}
              stroke={MODE_COLORS[modeKey]}
              fill={MODE_COLORS[modeKey]}
              fillOpacity={0.18}
              strokeWidth={2}
              isAnimationActive={false}
            />
          ))}
          <Legend
            payloadUniqBy={(entry) => entry.dataKey}
            wrapperStyle={{ fontSize: 11, color: COLORS.axis, paddingTop: 4 }}
            iconType="circle"
          />
          <Tooltip content={<ModesTooltip t={t} />} />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
};

export const MapPerformanceChart = ({ items, t }) => {
  const data = useMemo(() => {
    if (!Array.isArray(items) || !items.length) return [];
    const groups = new Map();
    items.forEach((m) => {
      const name = m.mapName || "Unknown";
      const placement = Number(m.placement);
      const kills = Number(m.kills) || 0;
      const wins = m.isWin ? 1 : 0;
      if (!groups.has(name)) {
        groups.set(name, { mapName: name, matches: 0, placed: 0, placementSum: 0, killsSum: 0, wins: 0 });
      }
      const entry = groups.get(name);
      entry.matches += 1;
      if (Number.isFinite(placement) && placement > 0) {
        entry.placed += 1;
        entry.placementSum += placement;
      }
      entry.killsSum += kills;
      entry.wins += wins;
    });

    return Array.from(groups.values())
      .map((entry) => ({
        mapName: translateMapName(entry.mapName, t),
        matches: entry.matches,
        avgPlacement: entry.placed ? Math.round(entry.placementSum / entry.placed) : null,
        avgKills: entry.matches ? Number((entry.killsSum / entry.matches).toFixed(1)) : 0,
        wins: entry.wins,
      }))
      .sort((a, b) => b.matches - a.matches);
  }, [items, t]);

  if (!data.length) {
    return <div className="player-chart-empty">{t("pages.player.charts.emptyMaps")}</div>;
  }

  const chartHeight = Math.max(120, data.length * 36 + 28);

  return (
    <div className="match-chart match-chart--maps">
      <ResponsiveContainer width="100%" height={chartHeight}>
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 4, left: 0 }}>
          <CartesianGrid stroke={COLORS.grid} strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" stroke={COLORS.axis} tick={{ fontSize: 10 }} allowDecimals={false} />
          <YAxis
            type="category"
            dataKey="mapName"
            stroke={COLORS.axis}
            tick={{ fontSize: 11 }}
            width={84}
          />
          <Tooltip content={<MapTooltip t={t} />} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
          <Bar dataKey="matches" name={t("pages.player.stats.matchesPlayed")} fill={COLORS.kills} radius={[0, 6, 6, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};
