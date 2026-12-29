import React, { useState, useEffect, useLayoutEffect, useCallback, useReducer, useRef, lazy, Suspense } from "react";
import { Button, Spin, Tabs, Select, Tooltip } from "antd";
import { getLanguage, translate } from "react-switch-lang";
import {
  SyncOutlined,
  HeartOutlined,
  HeartFilled,
  LoadingOutlined,
  ArrowRightOutlined,
  TrophyOutlined,
  BarChartOutlined,
  HistoryOutlined,
  InboxOutlined,
  VideoCameraOutlined,
  ShareAltOutlined,
  UserOutlined,
  ClockCircleOutlined,
  WarningOutlined,
  QuestionCircleOutlined,
  HomeOutlined,
} from "@ant-design/icons";
import { useLocation, useParams, useNavigate, useSearchParams, Link } from "react-router-dom";
import { getPlayerData, getPlayerReports, getPlayerExtras } from "../api/player";
import { resolveAbsoluteApiUrl } from "../api/config";
import { addHistory, FAVORITES_UPDATED_EVENT, isFavorite, refreshFavorite, toggleFavorite } from "../cookie/store";
import { isAccountIdentifier, normalizePlatform, resolvePreferredPlayerName } from "../helpers/playerIdentity";
import { profilePath, profilePathByName } from "../helpers/profileLink";
import { keepProfileExtras, mergeProfileExtras } from "../helpers/playerExtras";
import { didNotAnswer, matchesNotLoaded, takesAway } from "../helpers/profileGaps";
import { fixed, getCurrentLocale, localUnits } from "../helpers/locale";
import { MAP_META } from "../helpers/mapMeta";
import { classifyPlayerError } from "../helpers/playerError";
import { trackEvent } from "../helpers/analytics";
import { resolveHistoryCandidate } from "../helpers/playerHistory";
import { statNumber, statDisplay } from "../helpers/playerStats";
import { withKnownName } from "../helpers/knownName";
import { countWord } from "../helpers/countWord";
import { playerAddress, playerTitle } from "../helpers/playerHeadMeta";
import { setCanonical } from "../router/useDocumentTitle";
import { pluralUa } from "../helpers/pluralUa";
import openNotification from "../component/Notification";
import PlayerPageSkeleton from "../component/skeletons/PlayerPageSkeleton";
import RankPercentile, { RankPercentileSpace } from "../component/ranks/RankPercentile";
import PlayerElsewhere from "../component/player/PlayerElsewhere";
import SeasonRecap from "../component/player/SeasonRecap";
import PcLauncherHint from "../component/player/PcLauncherHint";
import SinceLastVisit from "../component/player/SinceLastVisit";
import ProfileAge from "../component/player/ProfileAge";
import MapsTab from "./MapsTab";

const MapPerformanceChart = lazy(() =>
  import("../component/charts/MatchCharts").then((mod) => ({ default: mod.MapPerformanceChart }))
);
const ModesRadarChart = lazy(() =>
  import("../component/charts/MatchCharts").then((mod) => ({ default: mod.ModesRadarChart }))
);
const PerformanceTrendChart = lazy(() =>
  import("../component/charts/MatchCharts").then((mod) => ({ default: mod.PerformanceTrendChart }))
);
const PlacementDistributionChart = lazy(() =>
  import("../component/charts/MatchCharts").then((mod) => ({ default: mod.PlacementDistributionChart }))
);

// Only the code of the page behind the link. The replay itself waits for the
// click.
const preloadMatchPage = () => {
  import("./MatchReplayPage").catch(() => {});
};

const ChartFallback = () => (
  <div className="player-chart-empty" style={{ minHeight: 180, display: "flex", alignItems: "center", justifyContent: "center" }}>
    <Spin indicator={<LoadingOutlined style={{ fontSize: 28, color: "#fde82b" }} spin />} />
  </div>
);

const WeaponTier = ({ tier, t }) => {
  const tierVal = Math.max(0, Math.min(5, Number(tier) || 0));
  return (
    <span className="player-weapon-card__tier" title={t("pages.player.mastery.tier", { tier: tierVal })}>
      {[1, 2, 3, 4, 5].map((tierStep) => (
        <i key={`tier-${tierStep}`} className={tierStep <= tierVal ? "is-on" : ""} />
      ))}
    </span>
  );
};

const ProgressBars = ({ items, t }) => (
  <div className="player-chart-bars">
    {items.map((item) => (
      <div className="player-chart-bar" key={item.key}>
        <div className="player-chart-bar__head">
          <span>{t(item.labelKey)}{item.normalOnly ? ` (${t("pages.player.scope.normalShort")})` : ""}</span>
          <strong>{item.displayValue}</strong>
        </div>
        <div className="player-chart-bar__track">
          <span style={{ width: `${clampPercent(item.value, item.max)}%` }} />
        </div>
      </div>
    ))}
  </div>
);

const StatTiles = ({ items, stats, dense = false, t }) => (
  <div className={`player-stat-grid${dense ? " player-stat-grid--dense" : ""}`}>
    {items.map((item) => (
      <div key={item.key} className="player-stat-tile">
        <span className="player-stat-tile__label">{t(item.labelKey)}</span>
        <span className="player-stat-tile__value">{getDisplay(stats, item.key, item.fallback)}</span>
      </div>
    ))}
  </div>
);

// The season adds normal and ranked matches up, but for some numbers PUBG
// reports nothing about ranked, and those cover the normal ones alone.
const isNormalOnly = (stats, key) => stats?.[key]?.scope === "normal";

const OVERVIEW_ITEMS = [
  { key: "matchesPlayed", labelKey: "pages.player.stats.matchesPlayed", fallback: "0" },
  { key: "wins", labelKey: "pages.player.stats.wins", fallback: "0" },
  { key: "kd", labelKey: "pages.player.stats.kd", fallback: "0" },
  { key: "wlPercentage", labelKey: "pages.player.stats.wlPercentage", fallback: "0%" },
  { key: "top10Rate", labelKey: "pages.player.stats.top10Rate", fallback: "0%" },
  { key: "timePlayed", labelKey: "pages.player.stats.timePlayed", fallback: "0h" },
  { key: "avgDamage", labelKey: "pages.player.stats.avgDamage", fallback: "0" },
  { key: "killsPerMatch", labelKey: "pages.player.stats.killsPerMatch", fallback: "0" },
];

const ADVANCED_ITEMS = [
  { key: "kills", labelKey: "pages.player.stats.kills", fallback: "0" },
  { key: "deaths", labelKey: "pages.player.stats.deaths", fallback: "0" },
  { key: "top10s", labelKey: "pages.player.stats.top10s", fallback: "0" },
  { key: "longestKill", labelKey: "pages.player.stats.longestKill", fallback: "0" },
  { key: "longestSurvival", labelKey: "pages.player.stats.longestSurvival", fallback: "0h 0m" },
  { key: "assists", labelKey: "pages.player.stats.assists", fallback: "0" },
  // "Knocks" is what the game and its players call a DBNO; DBNO is the API's
  // word for it. One name everywhere: this grid, the match card, the lobby
  // scoreboard and the weapons tab.
  { key: "dbnos", labelKey: "pages.player.stats.dbnos", fallback: "0" },
  { key: "headshotRate", labelKey: "pages.player.stats.headshotRate", fallback: "0%" },
  { key: "mvp", labelKey: "pages.player.stats.revives", fallback: "0" },
  { key: "heals", labelKey: "pages.player.stats.heals", fallback: "0" },
  { key: "boosts", labelKey: "pages.player.stats.boosts", fallback: "0" },
  { key: "roadKills", labelKey: "pages.player.stats.roadKills", fallback: "0" },
  { key: "vehicleDestroys", labelKey: "pages.player.stats.vehicleDestroys", fallback: "0" },
  { key: "teamKills", labelKey: "pages.player.stats.teamKills", fallback: "0" },
  { key: "suicides", labelKey: "pages.player.stats.suicides", fallback: "0" },
  { key: "bestGameKills", labelKey: "pages.player.stats.bestGameKills", fallback: "0" },
  { key: "bestKillStreak", labelKey: "pages.player.stats.bestKillStreak", fallback: "0" },
  { key: "weaponsAcquired", labelKey: "pages.player.stats.weaponsAcquired", fallback: "0" },
  { key: "distanceOnFoot", labelKey: "pages.player.stats.distanceOnFoot", fallback: "0 m" },
  { key: "distanceByVehicle", labelKey: "pages.player.stats.distanceByVehicle", fallback: "0 m" },
  { key: "distanceSwum", labelKey: "pages.player.stats.distanceSwum", fallback: "0 m" },
];

const MODE_ITEMS = [
  { key: "matchesPlayed", labelKey: "pages.player.stats.matchesPlayed", fallback: "0" },
  { key: "wins", labelKey: "pages.player.stats.wins", fallback: "0" },
  { key: "kd", labelKey: "pages.player.stats.kd", fallback: "0" },
  { key: "wlPercentage", labelKey: "pages.player.stats.wlPercentage", fallback: "0%" },
  { key: "top10Rate", labelKey: "pages.player.stats.top10Rate", fallback: "0%" },
  { key: "avgDamage", labelKey: "pages.player.stats.avgDamageShort", fallback: "0" },
];

const MODE_ORDER = ["solo", "duo", "squad"];
const MODE_LABELS = {
  solo: "pages.player.modes.solo",
  duo: "pages.player.modes.duo",
  squad: "pages.player.modes.squad",
};

const REPORT_FILTER_OPTIONS = [
  { value: "all", labelKey: "pages.player.reports.all" },
  { value: "kill", labelKey: "pages.player.stats.kills" },
  { value: "death", labelKey: "pages.player.stats.deaths" },
];

// One end of a pubg.report encounter. Named text when there is no profile to
// point at, a link when there is.
const ReportName = ({ name, platform, t }) => {
  const to = profilePathByName(platform, name);
  const label = name || t("pages.player.common.unknown");
  return <strong>{to ? <Link className="profile-link" to={to}>{label}</Link> : label}</strong>;
};

const getDisplay = (stats, key, fallback = "0") => statDisplay(stats, key, fallback);

const getSeasonLabel = (seasonId, t) => {
  if (typeof seasonId !== "string" || !seasonId.trim()) return t("pages.player.seasons.unknown");
  const match = seasonId.match(/(\d+)\s*$/);
  if (!match) {
    const segments = seasonId.trim().split(".").filter(Boolean);
    return t("pages.player.seasons.named", { season: segments[segments.length - 1] || seasonId.trim() });
  }
  return t("pages.player.seasons.named", { season: `#${match[1]}` });
};

const translateSeasonLabel = (label, t) => {
  if (label === "Unknown Season") return t("pages.player.seasons.unknown");
  return label?.replace(/^Season (.+)$/, (_, season) => t("pages.player.seasons.named", { season }));
};

// The past season on screen, or null for the one being played. That one is
// asked for without a name, so a page left open moves on with the game.
const pastSeasonOf = (data) => {
  const id = data?.season?.id || data?.selectedSeasonId || null;
  return data?.season?.isCurrentSeason || id === data?.currentSeasonId ? null : id;
};

const translateModeLabel = (label, t) => label?.replace(/\b(solo|duo|squad)\b/gi, (mode) => {
  const translated = t(MODE_LABELS[mode.toLowerCase()]);
  return translated.toLowerCase() === mode.toLowerCase() ? mode : translated;
});

const translateRankLabel = (label, t) => label === "Unranked" ? t("pages.player.rank.unranked") : label;

const getReportTypeLabel = (type, t) => {
  if (type === "kill") return t("pages.player.reports.kill");
  if (type === "death") return t("pages.player.reports.death");
  return t("pages.player.reports.other");
};

const getReportTypeClass = (type) => {
  if (type === "kill") return "player-report-badge--kill";
  if (type === "death") return "player-report-badge--death";
  return "player-report-badge--other";
};

const formatReportDate = (value, fallback = "") => {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback || value;
  return date.toLocaleString(getCurrentLocale());
};

const formatRankPoints = (value, t) => {
  if (value == null || value === "") return t("pages.player.common.notAvailable");
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed.toLocaleString(getCurrentLocale()) : t("pages.player.common.notAvailable");
};

const formatTopPercentage = (value) => {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  const fixed = parsed.toFixed(4).replace(/\.?0+$/, "");
  return fixed || "0";
};

const formatRankPlacement = (rankedInfo, t) => {
  if (!rankedInfo || typeof rankedInfo !== "object") return null;

  const rank = Number(rankedInfo?.leaderboardRank);
  const top = formatTopPercentage(rankedInfo?.topPercentage);
  const hasRank = Number.isFinite(rank) && rank > 0;
  const hasTop = typeof top === "string";

  if (!hasRank && !hasTop) return null;
  const topLabel = t("pages.player.rank.top", { percent: top });
  if (hasRank && hasTop) return `#${rank} (${topLabel})`;
  if (hasRank) return `#${rank}`;
  return topLabel;
};

// Ranked's own average finishing place. A placement is 1-based, so anything at
// or below zero is PUBG not reporting one.
const formatAvgPlacement = (value, t) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return t("pages.player.rank.avgPlace", { place: fixed(parsed, 1) });
};

const getStatValue = (stats, key, fallback = 0) => statNumber(stats, key) ?? fallback;

const clampPercent = (value, max) => {
  const parsedValue = Number(value);
  const parsedMax = Number(max);
  if (!Number.isFinite(parsedValue) || !Number.isFinite(parsedMax) || parsedMax <= 0) return 0;
  if (parsedValue <= 0) return 0;
  return Math.max(4, Math.min(100, (parsedValue / parsedMax) * 100));
};

const getPlacementMeta = (placement) => {
  const parsed = Number(placement);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return { tier: "na", value: null };
  }
  if (parsed === 1) return { tier: "win", value: parsed };
  if (parsed <= 10) return { tier: "top10", value: parsed };
  if (parsed <= 25) return { tier: "top25", value: parsed };
  return { tier: "rest", value: parsed };
};

const RP_TOOLTIP_KEYS = {
  noBaseline: "pages.player.matches.rpTooltipNoBaseline",
  group: "pages.player.matches.rpTooltipGroup",
  unattributed: "pages.player.matches.rpTooltipUnattributed",
  pending: "pages.player.matches.rpTooltipPending",
};

// The group total is the only number this feature can produce for a normal
// session, so it has to be readable on its own: a verb rather than a sign, an
// unsigned number, and the denominator named in the sentence. Method stays on
// the per-row hint.
const RP_MATCH_FORMS = ["рейтинговий матч", "рейтингові матчі", "рейтингових матчів"];

const rpSummaryLine = (rankPoints, shown, t) => {
  if (!rankPoints) return null;
  const { kind, value, matches, since, decay } = rankPoints;
  const amount = Math.abs(Number(value) || 0);
  const direction = Number(value) > 0 ? "Gained" : Number(value) < 0 ? "Lost" : "Flat";

  if (kind === "adjustment") {
    if (!amount) return null;
    // The server says when the game's rule for inactivity applies. Any other
    // change is a match PUBG has not counted, or will not.
    return {
      kind,
      text: t(`pages.player.matches.${decay ? "rpSummaryDecay" : `rpSummaryUncounted${direction}`}`, {
        value: amount,
        since: formatMatchDate(since, t),
      }),
    };
  }

  if (kind !== "group") return null;
  const counted = Number(matches) || 0;
  // No row here belongs to the change: the rank is read more often than the list.
  const form = !shown ? "Unlisted" : counted > shown ? "Partial" : counted === 1 ? "One" : "";
  return {
    kind,
    text: t(`pages.player.matches.rpSummary${direction}${form}`, {
      value: amount,
      since: formatMatchDate(since, t),
      count: counted,
      shown,
      matches: pluralUa(counted, RP_MATCH_FORMS),
    }),
  };
};

const formatSignedRp = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed === 0) return "0";
  return parsed > 0 ? `+${parsed}` : `${parsed}`;
};

const formatMatchDate = (value, t) => {
  if (!value) return t("pages.player.common.unknownTime");
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return t("pages.player.common.unknownTime");
  return date.toLocaleDateString(getCurrentLocale(), {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const getBanLabel = (banType, t) => {
  if (!banType) return t("pages.player.common.unknown");
  if (banType === "Innocent") return t("pages.player.ban.clean");
  if (banType === "TemporaryBan") return t("pages.player.ban.temporary");
  if (banType === "PermanentBan") return t("pages.player.ban.permanent");
  return banType;
};

const RANK_PROGRESS_STEPS = [
  { key: "bronze", label: "Bronze", min: 0, next: 1400, nextLabel: "Silver" },
  { key: "silver", label: "Silver", min: 1400, next: 1800, nextLabel: "Gold" },
  { key: "gold", label: "Gold", min: 1800, next: 2200, nextLabel: "Platinum" },
  { key: "platinum", label: "Platinum", min: 2200, next: 2600, nextLabel: "Crystal" },
  { key: "crystal", label: "Crystal", min: 2600, next: 3000, nextLabel: "Diamond" },
  { key: "diamond", label: "Diamond", min: 3000, next: 3400, nextLabel: "Master" },
  { key: "master", label: "Master", min: 3400, next: null, nextLabelKey: "pages.player.rank.max" },
  { key: "grandmaster", label: "Grandmaster", min: 3400, next: null, nextLabelKey: "pages.player.rank.max" },
  { key: "survivor", label: "Survivor", min: 3700, next: null, nextLabelKey: "pages.player.rank.max" },
  { key: "top500", label: "Top 500", min: 3700, next: null, nextLabelKey: "pages.player.rank.max" },
];

const getRankProgressMeta = (rankedInfo, t) => {
  const tier = String(rankedInfo?.tier || "").toLowerCase();
  const points = rankedInfo?.currentRankPoint == null || rankedInfo.currentRankPoint === ""
    ? NaN : Number(rankedInfo.currentRankPoint);
  const step = RANK_PROGRESS_STEPS.find((item) => item.key === tier) || null;

  if (!step || !Number.isFinite(points)) {
    return {
      progress: 0,
      leftLabel: translateRankLabel(rankedInfo?.label, t) || t("pages.player.rank.unranked"),
      rightLabel: t("pages.player.matches.ranked"),
      detail: t("pages.player.rank.noData"),
      pointsLabel: null,
      remainingLabel: t("pages.player.rank.noData"),
    };
  }

  if (!step.next) {
    return {
      progress: 100,
      leftLabel: step.label,
      rightLabel: t(step.nextLabelKey),
      detail: `${formatRankPoints(points, t)} RP`,
      pointsLabel: `${formatRankPoints(points, t)} RP`,
      remainingLabel: t("pages.player.rank.highestBracket"),
    };
  }

  const remaining = Math.max(step.next - points, 0);
  const progress = Math.max(0, Math.min(100, ((points - step.min) / (step.next - step.min)) * 100));
  const remainingLabel = t("pages.player.rank.remaining", { points: formatRankPoints(remaining, t), tier: step.nextLabel });
  return {
    progress,
    leftLabel: step.label,
    rightLabel: step.nextLabel,
    detail: `${formatRankPoints(points, t)} RP - ${remainingLabel}`,
    pointsLabel: `${formatRankPoints(points, t)} RP`,
    remainingLabel,
  };
};

const getSurvivalMasteryTierMeta = (survivalMastery, t) => {
  const parsedTier = Number(survivalMastery?.tier);
  const parsedLevel = Number(survivalMastery?.level);

  const tier = Number.isFinite(parsedTier) && parsedTier > 0
    ? parsedTier
    : Number.isFinite(parsedLevel) && parsedLevel > 0
      ? Math.floor((parsedLevel - 1) / 100) + 1
      : null;

  if (!tier) return null;

  const normalizedTier = Math.max(1, Math.min(5, Math.round(tier)));
  return {
    tier: normalizedTier,
    label: t("pages.player.mastery.survivalTier", { tier: normalizedTier }),
    iconUrl: `/images/mastery/SM_tier_${normalizedTier}.png`,
  };
};

const INITIAL_REPORTS = { status: "idle", data: null, filter: "all" };
function reportsReducer(state, action) {
  switch (action.type) {
    case "reset": return INITIAL_REPORTS;
    case "again": return { ...state, status: "idle" };
    case "loading": return { ...state, status: "loading" };
    case "loaded": return { ...state, status: action.data ? "ready" : "failed", data: action.data || state.data };
    case "setFilter": return { ...state, filter: action.filter };
    default: return state;
  }
}

// The open tab lives in the address: Back from a match returns to the list the
// match was opened from, and a link can point at a tab. The first is the default.
const TAB_KEYS = ["overview", "season", "modes", "charts", "matches", "maps", "weapons", "squad", "reports"];

// How tall the page was when it was left, by history entry. Back returns the old
// position before the data is here, and a shorter placeholder would cut it off.
const leftHeights = new Map();
// The lowest the placeholder's stat card gets, on a wide screen.
const SKELETON_CARD_PX = 500;

const INITIAL_SESSION = {
  isFavorited: false,
  favoriteLoading: false,
};

// The backend records at most one rank reading a minute per player, so a faster
// return trip asks PUBG for something nobody can store.
const REFRESH_ON_RETURN_MS = 60 * 1000;

function sessionReducer(state, action) {
  switch (action.type) {
    case "reset": return INITIAL_SESSION;
    case "setFavorited": return { ...state, isFavorited: action.value };
    case "favoriteStart": return { ...state, favoriteLoading: true };
    case "favoriteEnd": return { ...state, favoriteLoading: false };
    default: return state;
  }
}

const PlayerPage = ({ t }) => {
  const { platform, gameId } = useParams();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const activeTabKey = TAB_KEYS.includes(search.get("tab")) ? search.get("tab") : TAB_KEYS[0];
  // Replaced, not pushed: nine tabs would bury the page the visitor came from.
  const showTab = (key) => {
    const params = new URLSearchParams(search);
    if (key === TAB_KEYS[0]) params.delete("tab");
    else params.set("tab", key);
    setSearch(params, { replace: true });
  };
  const { key: visit } = useLocation();
  const pageRef = useRef(null);
  const shownVisitRef = useRef(visit);
  useLayoutEffect(() => { shownVisitRef.current = visit; }, [visit]);
  useLayoutEffect(() => () => {
    if (pageRef.current) leftHeights.set(visit, pageRef.current.offsetHeight);
  }, [visit]);
  // On from the first render, or the page paints an empty frame before the
  // effect that starts the lookup has run.
  // oxlint-disable-next-line react-doctor/rerender-state-only-in-handlers
  const [loading, setLoading] = useState(Boolean(platform && gameId));
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reports, reportsDispatch] = useReducer(reportsReducer, INITIAL_REPORTS);
  const { status: reportsStatus, data: reportsData, filter: reportsFilter } = reports;
  const [session, sessionDispatch] = useReducer(sessionReducer, INITIAL_SESSION);
  const { isFavorited, favoriteLoading } = session;
  const reportsRequestRef = useRef(null);
  const dataRequestRef = useRef(null);
  const lastFetchAtRef = useRef(0);

  const routeKey = `${platform || ""}|${gameId || ""}`;
  const [loadedRouteKey, setLoadedRouteKey] = useState(routeKey);
  const routeChanged = loadedRouteKey !== routeKey;

  // Must reset during render: an effect would let the effects below fire once with the previous player's payload.
  if (routeChanged) {
    // The cleanup above comes too late here: by then the next player's
    // placeholder has taken the place of this page.
    if (pageRef.current) leftHeights.set(shownVisitRef.current, pageRef.current.offsetHeight);
    setLoadedRouteKey(routeKey);
    setData(null);
    setError(null);
    setLoading(true);
    dataRequestRef.current = null;
    reportsRequestRef.current = null;
    reportsDispatch({ type: "reset" });
    sessionDispatch({ type: "reset" });
  }

  // What an answer that comes back later finds on the page, and the current `t`:
  // neither may restart the lookup by changing.
  const shownRef = useRef(null);
  shownRef.current = data;
  useEffect(() => () => { shownRef.current = null; }, []);
  const tRef = useRef(t);
  tRef.current = t;

  // `refresh` asks again for the profile on screen, `silent` does it without
  // being asked to. `track` is set only by the route-load call: anything else
  // is the same lookup again, not a new one.
  const fetchData = useCallback(async (seasonId = null, { silent = false, refresh = silent, track = false } = {}) => {
    // Not a key made of the request: A, B and back to A asks for A twice, and
    // the first of the two must not pass for the second.
    const request = {};
    dataRequestRef.current = request;
    // Stamped before the request, not after, so a slow one cannot be joined by a
    // second return trip while it is still in the air.
    lastFetchAtRef.current = Date.now();
    if (!silent) setLoading(true);

    let payload = null;
    let failure = null;
    try {
      const response = await getPlayerData(platform, gameId, seasonId, {
        notify: false,
        source: refresh ? "refresh" : undefined,
      });
      payload = response?.data?.data || response?.data || null;
      if (!payload) failure = classifyPlayerError(response);
    } catch (err) {
      failure = classifyPlayerError(err);
    }
    if (dataRequestRef.current !== request) return;

    setLoading(false);
    if (track) {
      trackEvent("player_lookup", { platform: normalizePlatform(platform), result: failure ? failure.code : "found" });
    }
    const shown = shownRef.current;
    payload = withKnownName(payload, platform, shown);
    if (payload) {
      // Nobody asked for a silent refresh, so it may not cost the page anything.
      if (silent && takesAway(shown, payload)) return;
      setData((previous) => keepProfileExtras(previous, payload));
      setError(null);
      return;
    }

    if (silent) return;
    if (!shown) {
      setError(failure);
      return;
    }
    // The page keeps what it has: slightly older numbers beat an error card.
    const label = tRef.current;
    const opening = seasonId && seasonId !== (shown.season?.id || shown.selectedSeasonId);
    openNotification(
      "error",
      opening
        ? label("pages.player.refresh.seasonFailed", { season: getSeasonLabel(seasonId, label) })
        : label("pages.player.refresh.failed"),
      label(`pages.playerError.${failure.code}.description`)
    );
  }, [platform, gameId]);

  const fetchReports = useCallback(async (accountId, playerName) => {
    const request = {};
    reportsRequestRef.current = request;
    reportsDispatch({ type: "loading" });
    let clips = null;
    try {
      const response = await getPlayerReports(accountId, playerName);
      clips = response?.data ?? null;
    } catch (_e) {
      // Same as an answer without data: the clips are unknown, not absent.
    }
    if (reportsRequestRef.current === request) reportsDispatch({ type: "loaded", data: clips });
  }, []);

  const syncFavoriteState = useCallback(async () => {
    const favoriteId = data?.platformInfo?.platformUserId || gameId || null;
    if (!favoriteId) {
      sessionDispatch({ type: "setFavorited", value: false });
      return;
    }

    const value = await isFavorite(favoriteId, platform);
    sessionDispatch({ type: "setFavorited", value });
  }, [data?.platformInfo?.platformUserId, gameId, platform]);

  const handleToggleFavorite = useCallback(async () => {
    if (!data || favoriteLoading) return;

    const preferredName = resolvePreferredPlayerName(data?.platformInfo?.platformUserHandle, gameId);

    const payload = {
      id: data?.platformInfo?.platformUserId || gameId,
      gameId: data?.platformInfo?.platformUserId || gameId,
      accountId: data?.platformInfo?.platformUserId || null,
      nickname: preferredName || gameId,
      platform: platform || data?.platformInfo?.platformSlug || "steam",
      avatarUrl: data?.platformInfo?.avatarUrl || null,
    };

    sessionDispatch({ type: "favoriteStart" });
    try {
      const result = await toggleFavorite(payload);
      if (result?.full) {
        openNotification("warning", t("pages.favorites.fullTitle"), t("pages.favorites.fullText", { max: result.max }));
      }
      if (result && typeof result.favorited === "boolean") {
        sessionDispatch({ type: "setFavorited", value: result.favorited });
      } else {
        await syncFavoriteState();
      }
    } finally {
      sessionDispatch({ type: "favoriteEnd" });
    }
  }, [data, favoriteLoading, gameId, platform, syncFavoriteState, t]);

  useEffect(() => {
    if (platform && gameId) {
      fetchData(null, { track: true });
    }
  }, [platform, gameId, fetchData]);

  // A player leaves this page open, plays a match and switches back to it.
  // Nothing asked the API in between, so no rank reading was stored and the
  // match can never get a delta of its own -- it lands in a group with whatever
  // else was played. Refetching on return closes that gap, silently: the page
  // keeps what it is showing instead of blinking through the skeleton.
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      if (!data || loading) return;
      if (Date.now() - lastFetchAtRef.current < REFRESH_ON_RETURN_MS) return;
      fetchData(pastSeasonOf(data), { silent: true });
    };
    document.addEventListener("visibilitychange", onReturn);
    return () => document.removeEventListener("visibilitychange", onReturn);
  }, [data, loading, fetchData]);

  // The clips come from another site and only their own tab shows them. A
  // boolean, not `data` itself: extras merging into it must not ask again.
  const reportsWanted = activeTabKey === "reports" && reportsStatus === "idle" && Boolean(data);
  useEffect(() => {
    if (!reportsWanted) return;
    fetchReports(
      data?.platformInfo?.platformUserId || null,
      data?.platformInfo?.platformUserHandle || gameId || null
    );
  }, [reportsWanted, data?.platformInfo?.platformUserId, data?.platformInfo?.platformUserHandle, gameId, fetchReports]);

  useEffect(() => {
    if (data?.profile?.status !== "deferred") return undefined;

    let cancelled = false;
    (async () => {
      let extras = null;
      try {
        const response = await getPlayerExtras(platform, gameId);
        extras = response?.data ?? null;
      } catch (_e) {
        // Said by the status below.
      }
      // A failure must not stay "deferred": the next answer comes in as
      // "deferred" again, and only a change starts this effect.
      if (!cancelled) setData((prev) => mergeProfileExtras(prev, extras || { status: "error" }));
    })();

    return () => {
      cancelled = true;
    };
  }, [data?.profile?.status, platform, gameId]);

  // Favourites open a player by account id, and the head made from the address
  // has no name for one.
  const handle = data?.platformInfo?.platformUserHandle;
  useEffect(() => {
    if (!isAccountIdentifier(gameId) || !handle || isAccountIdentifier(handle)) return;
    document.title = playerTitle(handle);
    setCanonical(playerAddress(normalizePlatform(platform), handle));
  }, [platform, gameId, handle]);

  const handleUpdate = () => {
    fetchData(pastSeasonOf(data), { refresh: true });
    reportsDispatch({ type: "again" });
  };

  useEffect(() => {
    const candidate = resolveHistoryCandidate({ data, routeGameId: gameId, routePlatform: platform });
    if (!candidate) return;

    addHistory(
      candidate.platform,
      candidate.gameId,
      candidate.nickname,
      candidate.avatar,
      candidate.rankIconUrl,
      candidate.rankLabel,
      candidate.rating
    );
  }, [data, platform, gameId]);

  useEffect(() => {
    syncFavoriteState();
  }, [syncFavoriteState]);

  useEffect(() => {
    refreshFavorite(platform, data?.platformInfo);
  }, [platform, data?.platformInfo]);

  useEffect(() => {
    const onFavoritesUpdated = () => {
      syncFavoriteState();
    };

    // How the other tabs announce it. Without a key the whole storage was wiped.
    const onStorageUpdated = (event) => {
      if (event.key === "favorites" || event.key === null) syncFavoriteState();
    };

    window.addEventListener(FAVORITES_UPDATED_EVENT, onFavoritesUpdated);
    window.addEventListener("storage", onStorageUpdated);
    return () => {
      window.removeEventListener(FAVORITES_UPDATED_EVENT, onFavoritesUpdated);
      window.removeEventListener("storage", onStorageUpdated);
    };
  }, [syncFavoriteState]);

  // The census samples Steam lobbies alone.
  const standingRoom = normalizePlatform(platform) === "steam" ? <RankPercentileSpace t={t} /> : null;

  if (loading || routeChanged) {
    const room = leftHeights.get(visit);
    return (
      <div style={room ? { position: "relative", height: room, overflow: "hidden" } : undefined}>
        <PlayerPageSkeleton
          label={t("pages.player.loading")}
          overviewTiles={OVERVIEW_ITEMS.length}
          advancedTiles={ADVANCED_ITEMS.length}
          statCards={room ? Math.ceil(room / SKELETON_CARD_PX) : 1}
          quickScope={t("pages.player.scope.lifetime")}
          standing={standingRoom}
        />
      </div>
    );
  }

  if (error) {
    const code = error?.code || "generic";
    const errorIcon =
      code === "not_found" ? <UserOutlined /> :
      code === "rate_limit" || code === "busy" || code === "daily_limit" ? <ClockCircleOutlined /> :
      code === "private" || code === "network" || code === "unavailable" ? <WarningOutlined /> :
      <QuestionCircleOutlined />;

    const tipsKey = `pages.playerError.${code}.tips`;
    const tips = t(tipsKey);
    const tipList = typeof tips === "string" ? tips.split("|") : [];

    return (
      <div className="player-error">
        <div className={`player-error__card player-error__card--${code}`}>
          <div className="player-error__icon">{errorIcon}</div>
          <h2 className="player-error__title">{t(`pages.playerError.${code}.title`)}</h2>
          <p className="player-error__description">{t(`pages.playerError.${code}.description`)}</p>

          {isAccountIdentifier(gameId) ? null : (
            <div className="player-error__query">
              <span>{t("pages.playerError.searched")}</span>
              <strong>{(platform || "steam").toUpperCase()} - {gameId}</strong>
            </div>
          )}

          {code === "not_found" && !isAccountIdentifier(gameId) ? (
            <PlayerElsewhere platform={platform} gameId={gameId} />
          ) : null}

          {tipList.length ? (
            <ul className="player-error__tips">
              {tipList.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          ) : null}

          {error?.message && code === "generic" ? (
            <div className="player-error__raw">{error.message}</div>
          ) : null}

          <div className="player-error__actions">
            <Button
              type="primary"
              icon={<SyncOutlined />}
              onClick={() => fetchData()}
            >
              {t("pages.playerError.retry")}
            </Button>
            <Button icon={<HomeOutlined />} onClick={() => navigate("/")}>
              {t("pages.playerError.home")}
            </Button>
            <Button type="link" icon={<QuestionCircleOutlined />} onClick={() => navigate("/help")}>
              {t("pages.playerError.help")}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const stats = data?.segments?.[0]?.stats || {};
  const seasons = Array.isArray(data?.seasons) ? data.seasons : [];
  const season = data?.season || null;
  const seasonStats = season?.stats || {};
  const seasonNormalStats = season?.breakdown?.normal || null;
  const seasonRankedStats = season?.breakdown?.ranked || null;
  const lifetimeModes = data?.modes || {};
  const seasonModes = season?.modes || {};
  const activeSeasonId = season?.id || data?.selectedSeasonId || null;
  const activeSeasonMeta = seasons.find((item) => item.id === activeSeasonId) || null;
  const seasonLabel = translateSeasonLabel(activeSeasonMeta?.label, t)
    || (activeSeasonId ? getSeasonLabel(activeSeasonId, t) : t("pages.player.seasons.current"));
  const normalUnanswered = didNotAnswer(data, "season");
  const rankedUnanswered = didNotAnswer(data, "ranked");
  const seasonSubtitle = season?.includesRanked && !normalUnanswered ? t("pages.player.seasons.normalAndRanked") : null;
  const seasonGap = rankedUnanswered
    ? t("pages.player.unanswered.ranked")
    : normalUnanswered ? t("pages.player.unanswered.normal") : null;
  const seasonOptions = seasons.map((item) => ({
    value: item.id,
    label: item.isCurrentSeason
      ? t("pages.player.seasons.currentOption", { season: translateSeasonLabel(item.label, t) })
      : translateSeasonLabel(item.label, t),
  }));
  const headerRankedInfo = season?.rankedInfo || null;
  const headerRankPlacement = formatRankPlacement(headerRankedInfo, t);
  const rankUnknown = !headerRankedInfo && rankedUnanswered;
  // The rank in the header is the season's on screen, whatever tab is open.
  const pastSeasonLabel = pastSeasonOf(data) ? seasonLabel : null;
  const rankBadgeUrl = headerRankedInfo?.iconUrl || headerRankedInfo?.iconFallbackUrl || "/images/ranks/opgg/unranked.webp";
  const rankTitle = rankUnknown
    ? t("pages.player.unanswered.rank")
    : translateRankLabel(headerRankedInfo?.label, t) || t("pages.player.rank.unranked");
  const rankProgress = rankUnknown
    ? { progress: 0, leftLabel: rankTitle, rightLabel: null, pointsLabel: null, remainingLabel: t("pages.player.unanswered.rankHint") }
    : getRankProgressMeta(headerRankedInfo, t);
  const profile = data?.profile || {};
  const clan = profile?.clan || null;
  const survivalMastery = profile?.survivalMastery || null;
  const survivalMasteryTier = getSurvivalMasteryTierMeta(survivalMastery, t);
  const weaponMastery = Array.isArray(profile?.weaponMastery) ? profile.weaponMastery : [];
  const matchSummary = data?.matches?.summary || {};
  const matchItems = Array.isArray(data?.matches?.items) ? data.matches.items : [];
  const missingMatches = matchesNotLoaded(data);
  const matchesUnknown = !matchItems.length && (didNotAnswer(data, "matches") || missingMatches > 0);

  const squadAggregates = (() => {
    const map = new Map();
    matchItems.forEach((match) => {
      const teammates = Array.isArray(match.teammates) ? match.teammates : [];
      teammates.forEach((tm) => {
        if (!tm.accountId) return;
        const existing = map.get(tm.accountId) || {
          accountId: tm.accountId,
          name: tm.name,
          shared: 0,
          totalKills: 0,
          totalDamage: 0,
          bestPlacement: null,
        };
        existing.shared += 1;
        existing.totalKills += Number(tm.kills) || 0;
        existing.totalDamage += Number(tm.damage) || 0;
        if (tm.placement && (!existing.bestPlacement || tm.placement < existing.bestPlacement)) {
          existing.bestPlacement = tm.placement;
        }
        if (tm.name && tm.name !== "Unknown") existing.name = tm.name;
        map.set(tm.accountId, existing);
      });
    });
    return Array.from(map.values()).sort((a, b) => b.shared - a.shared || b.totalKills - a.totalKills);
  })();
  const matchRegions = profile?.matchRegions && typeof profile.matchRegions === "object" ? profile.matchRegions : {};
  // PUBG never says who queued together, so the extras call measures how much of
  // a mate's own recent history was spent in this player's matches. A mate with
  // no such measurement (not in yet, failed, or no history on this platform) is
  // party when seen in more than one match here. A bot is never party.
  const overlapByAccount = new Map(
    (Array.isArray(profile?.party) ? profile.party : [])
      .filter((row) => Number(row.theirMatches) > 0)
      .map((row) => [row.accountId, row])
  );
  const partyIds = new Set(
    squadAggregates
      .filter((mate) => isAccountIdentifier(mate.accountId))
      .filter((mate) => {
        const measured = overlapByAccount.get(mate.accountId);
        return measured ? measured.isParty : mate.shared > 1;
      })
      .map((mate) => mate.accountId)
  );
  const standing = (
    <RankPercentile
      t={t}
      rankPoint={headerRankedInfo?.currentRankPoint}
      seasonId={activeSeasonId}
      platform={data?.platformInfo?.platformSlug || platform}
    />
  );
  const awaitsStanding = standingRoom && !pastSeasonLabel && Number.isFinite(headerRankedInfo?.currentRankPoint);
  const banLabel = getBanLabel(profile?.banType, t);
  const hasBanWarning = profile?.banType && profile.banType !== "Innocent";

  const quickStats = [
    { key: "wins", labelKey: "pages.player.stats.wins", value: getDisplay(stats, "wins", "0") },
    { key: "kd", labelKey: "pages.player.stats.kd", value: getDisplay(stats, "kd", "0") },
    { key: "matchesPlayed", labelKey: "pages.player.stats.matchesPlayed", value: getDisplay(stats, "matchesPlayed", "0") },
    { key: "wlPercentage", labelKey: "pages.player.stats.wlPercentage", value: getDisplay(stats, "wlPercentage", "0%") },
    { key: "top10Rate", labelKey: "pages.player.stats.top10Rate", value: getDisplay(stats, "top10Rate", "0%") },
  ];

  const renderStatCard = (title, sourceStats, subtitle = null) => (
    <section className="player-card">
      <div className="player-card__head">
        <h3>{title}</h3>
        {subtitle ? <span>{subtitle}</span> : null}
      </div>

      <StatTiles items={OVERVIEW_ITEMS} stats={sourceStats} t={t} />
      <div className="player-card__divider" />
      <StatTiles items={ADVANCED_ITEMS} stats={sourceStats} dense t={t} />
    </section>
  );

  const seasonMenu = seasonOptions.length > 0 ? (
    <Select
      className="player-season-select"
      size="small"
      aria-label={t("other.words.season")}
      value={activeSeasonId || undefined}
      options={seasonOptions}
      onChange={(value) => fetchData(value)}
    />
  ) : null;

  const renderSeasonCard = () => {
    if (!season) {
      const unanswered = normalUnanswered || rankedUnanswered;
      return renderEmptyCard(seasonLabel, t(unanswered ? "pages.player.unanswered.season" : "pages.player.empty.season"), {
        controls: seasonMenu,
      });
    }

    const unrankedMatches = normalUnanswered ? "—" : getDisplay(seasonNormalStats, "matchesPlayed", "0");
    const rankedMatches = rankedUnanswered ? "—" : getDisplay(seasonRankedStats, "matchesPlayed", "0");
    const totalMatches = seasonGap ? "—" : getDisplay(seasonStats, "matchesPlayed", "0");
    const rankedInfo = season?.rankedInfo || null;
    const rankedPlacement = formatRankPlacement(rankedInfo, t);
    const sharedItems = (items) => items.filter((item) => !isNormalOnly(seasonStats, item.key));
    const normalOnlyItems = [...OVERVIEW_ITEMS, ...ADVANCED_ITEMS].filter((item) => isNormalOnly(seasonStats, item.key));
    const rankedAvgPlacement = formatAvgPlacement(rankedInfo?.avgRank, t);
    // Tier, RP and this average all come from the one mode the badge headlines,
    // so the hint names that mode instead of claiming every ranked match.
    const rankedAvgPlacementHint = rankedInfo?.mode
      ? t("pages.player.rank.avgPlaceModeHint", { mode: translateModeLabel(rankedInfo.mode, t) })
      : t("pages.player.rank.avgPlaceHint");

    return (
      <section className="player-card">
        <div className="player-card__head">
          <h3>{seasonLabel}</h3>
          <div className="player-card__controls">
            {seasonSubtitle ? <span>{seasonSubtitle}</span> : null}
            {seasonMenu}
          </div>
        </div>

        <div className="player-card__meta">
          {rankedInfo ? (
            <div className="player-meta-badge player-meta-badge--rank">
              <div className="player-rank">
                <img
                  src={rankedInfo.iconUrl}
                  alt={translateRankLabel(rankedInfo.label, t) || t("pages.player.rank.label")}
                  className="player-rank__icon"
                  onError={(e) => {
                    const fallback = rankedInfo?.iconFallbackUrl || "/images/ranks/opgg/unranked.webp";
                    const usedFallback = e.currentTarget.dataset.fallbackApplied === "1";

                    if (!usedFallback && fallback) {
                      e.currentTarget.dataset.fallbackApplied = "1";
                      e.currentTarget.src = fallback;
                      return;
                    }

                    e.currentTarget.onerror = null;
                    e.currentTarget.src = "/images/ranks/opgg/unranked.webp";
                  }}
                />
                <div className="player-rank__text">
                  <span>{translateRankLabel(rankedInfo.label, t) || t("pages.player.matches.ranked")}</span>
                  <strong>{`${formatRankPoints(rankedInfo.currentRankPoint, t)} RP`}</strong>
                  {rankedPlacement ? <small>{rankedPlacement}</small> : null}
                  {rankedAvgPlacement ? (
                    <small title={rankedAvgPlacementHint}>{rankedAvgPlacement}</small>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          <div className="player-meta-badge">
            <span>{t("pages.player.seasons.unrankedMatches")}</span>
            <strong>{unrankedMatches}</strong>
          </div>
          <div className="player-meta-badge">
            <span>{t("pages.player.seasons.rankedMatches")}</span>
            <strong>{rankedMatches}</strong>
          </div>
          <div className="player-meta-badge">
            <span>{t("pages.player.seasons.totalMatches")}</span>
            <strong>{totalMatches}</strong>
          </div>
        </div>
        {seasonGap ? <p className="player-card__note">{seasonGap}</p> : null}

        <div className="player-card__divider" />
        <StatTiles items={sharedItems(OVERVIEW_ITEMS)} stats={seasonStats} t={t} />
        <div className="player-card__divider" />
        <StatTiles items={sharedItems(ADVANCED_ITEMS)} stats={seasonStats} dense t={t} />

        {normalOnlyItems.length ? (
          <>
            <div className="player-card__divider" />
            <div className="player-stat-group">
              <h4>{t("pages.player.scope.normalCount", { count: unrankedMatches })}</h4>
              <span>{t("pages.player.scope.normalHint")}</span>
            </div>
            <StatTiles items={normalOnlyItems} stats={seasonStats} dense t={t} />
          </>
        ) : null}
      </section>
    );
  };

  const renderModeSection = (title, modes, subtitle = null) => {
    const availableModeKeys = MODE_ORDER.filter((modeKey) => {
      const modeStats = modes?.[modeKey]?.stats;
      return modeStats && Number(modeStats.matchesPlayed?.value || 0) > 0;
    });

    if (availableModeKeys.length === 0) return null;

    return (
      <section className="player-card">
        <div className="player-card__head">
          <h3>{title}</h3>
          {subtitle ? <span>{subtitle}</span> : null}
        </div>
        <div className="player-mode-grid">
          {availableModeKeys.map((modeKey) => {
            const modeStats = modes[modeKey].stats;
            return (
              <div className="player-mode-card" key={modeKey}>
                <div className="player-mode-card__title">{t(MODE_LABELS[modeKey])}</div>
                <div className="player-mode-card__stats">
                  {MODE_ITEMS.map((item) => (
                    <div className="player-mode-stat" key={`${modeKey}-${item.key}`}>
                      <span className="player-mode-stat__label">{t(item.labelKey)}</span>
                      <span className="player-mode-stat__value">
                        {getDisplay(modeStats, item.key, item.fallback)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  const renderWeaponsCard = () => {
    if (!weaponMastery.length) {
      if (profile?.status === "deferred") return renderEmptyCard(t("pages.weapons.title"), t("pages.weapons.loading"));
      if (Array.isArray(profile?.weaponMastery)) return renderEmptyCard(t("pages.weapons.title"), t("pages.weapons.empty"));
      // Not the extras alone: a server that has restarted since answers them
      // only for a player it has looked up again.
      return renderEmptyCard(t("pages.weapons.title"), t("pages.weapons.failed"), {
        action: <Button size="small" onClick={handleUpdate}>{t("pages.playerError.retry")}</Button>,
      });
    }

    const maxKills = Math.max(...weaponMastery.map((w) => w.kills || 0), 1);
    const categoryOrder = ["ar", "dmr", "sr", "smg", "lmg", "shotgun", "pistol", "throwable", "special", "other"];
    const grouped = weaponMastery.reduce((acc, weapon) => {
      const cat = weapon.category || "other";
      if (!acc[cat]) acc[cat] = [];
      acc[cat].push(weapon);
      return acc;
    }, {});
    const visibleCategories = categoryOrder.filter((cat) => grouped[cat]?.length);

    return (
      <section className="player-card">
        <div className="player-card__head">
          <h3>{t("pages.weapons.title")}</h3>
          <span>{t("pages.weapons.subtitle", { count: weaponMastery.length, word: countWord(weaponMastery.length, t("pages.weapons.words")) })}</span>
        </div>

        {visibleCategories.map((cat) => (
          <div className="player-weapon-section" key={cat}>
            <h4 className="player-weapon-section__title">
              {t(`pages.weapons.cat.${cat}`)}
              <span>{grouped[cat].length}</span>
            </h4>
            <div className="player-weapon-grid">
              {grouped[cat].map((weapon) => (
                <div className="player-weapon-card" key={weapon.raw}>
                  <div className="player-weapon-card__head">
                    {/* loading before src: set after it, Safari and Firefox
                        have already asked for the picture. */}
                    <img
                      loading="lazy"
                      src={`/images/weapons/${weapon.imageKey || weapon.raw}.webp`}
                      alt={weapon.name}
                      width={64}
                      height={32}
                      className="player-weapon-card__image"
                      onError={(e) => {
                        e.currentTarget.style.visibility = "hidden";
                      }}
                    />
                    <div className="player-weapon-card__title">
                      <strong>{weapon.name}</strong>
                      <span>{t("pages.player.mastery.level", { level: weapon.level })}</span>
                    </div>
                    <WeaponTier tier={weapon.tier} t={t} />
                  </div>
                  <div className="player-weapon-card__bar">
                    <span style={{ width: `${Math.max(6, Math.min(100, (weapon.kills / maxKills) * 100))}%` }} />
                  </div>
                  <div className="player-weapon-card__stats">
                    <div><span>{t("pages.weapons.kills")}</span><strong>{weapon.kills.toLocaleString(getCurrentLocale())}</strong></div>
                    <div><span>{t("pages.weapons.headshots")}</span><strong>{weapon.headshots.toLocaleString(getCurrentLocale())}</strong></div>
                    <div><span>{t("pages.weapons.damage")}</span><strong>{weapon.damage.toLocaleString(getCurrentLocale())}</strong></div>
                    <div><span>{t("pages.weapons.dmgPerKill")}</span><strong>{weapon.avgDamagePerKill}</strong></div>
                    <div><span>{t("pages.weapons.knocks")}</span><strong>{weapon.groggies.toLocaleString(getCurrentLocale())}</strong></div>
                    <div><span>{t("pages.weapons.longest")}</span><strong>{localUnits(`${weapon.longestKill}m`)}</strong></div>
                    <div><span>XP</span><strong>{weapon.xp.toLocaleString(getCurrentLocale())}</strong></div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>
    );
  };

  const renderSquadCard = () => {
    if (!squadAggregates.length) {
      return renderEmptyCard(t("pages.squad.title"), t(matchesUnknown ? "pages.player.unanswered.matches" : "pages.squad.empty"));
    }

    return (
      <section className="player-card">
        <div className="player-card__head">
          <h3>{t("pages.squad.title")}</h3>
          <span>{t("pages.squad.subtitle", { count: matchItems.length })}</span>
        </div>

        <div className="player-squad-list">
          {squadAggregates.map((mate) => {
            // Hoisted rather than called inline: an inline expression cannot be
            // vouched for by name, so navigationTargets.test.js refuses to
            // review one -- and it stops being evaluated twice per row.
            const to = profilePath(platform, mate.name, mate.accountId);
            return (
            <article className="player-squad-item" key={mate.accountId}>
              <div className="player-squad-item__main">
                <div className="player-squad-item__avatar">{mate.name?.charAt(0)?.toUpperCase() || "?"}</div>
                <div className="player-squad-item__meta">
                  {/* Ids are available here, so the bot guard applies. */}
                  <strong>
                    {to ? <Link className="profile-link" to={to}>{mate.name}</Link> : mate.name}
                  </strong>
                  <span>
                    {t("pages.squad.matchesShared", { count: mate.shared, word: countWord(mate.shared, t("pages.squad.sharedWords")) })}
                    {mate.bestPlacement ? ` - ${t("pages.squad.bestPlace")} #${mate.bestPlacement}` : ""}
                  </span>
                  {/* Only rendered once the overlap has actually been measured:
                      an unmeasured mate gets no line rather than a zero. */}
                  {overlapByAccount.has(mate.accountId) ? (
                    <small className="player-squad-item__overlap">
                      {t("pages.squad.overlap", {
                        shared: overlapByAccount.get(mate.accountId).sharedMatches,
                        total: overlapByAccount.get(mate.accountId).theirMatches,
                        percent: overlapByAccount.get(mate.accountId).sharePct.toLocaleString(getCurrentLocale()),
                      })}
                    </small>
                  ) : null}
                </div>
              </div>
              <div className="player-squad-item__stats">
                <div><span>{t("pages.squad.kills")}</span><strong>{mate.totalKills}</strong></div>
                <div><span>{t("pages.squad.damage")}</span><strong>{mate.totalDamage.toLocaleString(getCurrentLocale())}</strong></div>
              </div>
            </article>
            );
          })}
        </div>
      </section>
    );
  };

  const renderEmptyCard = (title, message, { action = null, controls = null } = {}) => (
    <section className="player-card player-card--empty">
      <div className="player-card__head">
        <h3>{title}</h3>
        {controls ? <div className="player-card__controls">{controls}</div> : null}
      </div>
      <div className="player-empty">
        <InboxOutlined className="player-empty__icon" />
        <span>{message}</span>
        {action}
      </div>
    </section>
  );

  const renderChartsCard = () => {
    const chartStats = season ? seasonStats : stats;
    const chartModes = season ? seasonModes : lifetimeModes;
    const modeRows = MODE_ORDER.flatMap((modeKey) => {
      const modeStats = chartModes?.[modeKey]?.stats;
      if (!modeStats || Number(modeStats.matchesPlayed?.value || 0) <= 0) return [];
      return [{
        key: modeKey,
        labelKey: MODE_LABELS[modeKey],
        value: getStatValue(modeStats, "avgDamage"),
        displayValue: getDisplay(modeStats, "avgDamage", "0"),
        max: 500,
      }];
    });

    const combatBars = [
      { key: "kd", labelKey: "pages.player.charts.kd", value: getStatValue(chartStats, "kd"), displayValue: getDisplay(chartStats, "kd", "0"), max: 8 },
      {
        key: "avgDamage",
        labelKey: "pages.player.stats.avgDamage",
        value: getStatValue(chartStats, "avgDamage"),
        displayValue: getDisplay(chartStats, "avgDamage", "0"),
        max: 500,
      },
      {
        key: "killsPerMatch",
        labelKey: "pages.player.stats.killsPerMatch",
        value: getStatValue(chartStats, "killsPerMatch"),
        displayValue: getDisplay(chartStats, "killsPerMatch", "0"),
        max: 5,
      },
      {
        key: "headshotRate",
        labelKey: "pages.player.charts.headshotRate",
        value: getStatValue(chartStats, "headshotRate"),
        displayValue: getDisplay(chartStats, "headshotRate", "0%"),
        normalOnly: isNormalOnly(chartStats, "headshotRate"),
        max: 60,
      },
    ];

    // No matches means no average, and a zero would read as a very bad player.
    const recent = (text) => (Number(matchSummary.total) > 0 ? text : "—");
    const resultBars = [
      {
        key: "wlPercentage",
        labelKey: "pages.player.charts.winRate",
        value: getStatValue(chartStats, "wlPercentage"),
        displayValue: getDisplay(chartStats, "wlPercentage", "0%"),
        max: 40,
      },
      {
        key: "top10Rate",
        labelKey: "pages.player.charts.top10Rate",
        value: getStatValue(chartStats, "top10Rate"),
        displayValue: getDisplay(chartStats, "top10Rate", "0%"),
        max: 80,
      },
      {
        key: "recentAvgKills",
        labelKey: "pages.player.charts.recentAvgKills",
        value: Number(matchSummary.avgKills || 0),
        displayValue: recent(fixed(matchSummary.avgKills || 0, 2)),
        max: 5,
      },
      {
        key: "recentAvgDamage",
        labelKey: "pages.player.charts.recentAvgDamage",
        value: Number(matchSummary.avgDamage || 0),
        displayValue: recent(`${Math.round(Number(matchSummary.avgDamage || 0))}`),
        max: 500,
      },
    ];

    // The charts call an empty list "no matches", which nobody knows here.
    const ofMatches = (chart) => matchesUnknown
      ? <div className="player-chart-empty">{t("pages.player.unanswered.matches")}</div>
      : <Suspense fallback={<ChartFallback />}>{chart}</Suspense>;

    return (
      <section className="player-card">
        <div className="player-card__head">
          <h3>{t("pages.player.cards.performanceCharts")}</h3>
          <span>{season ? seasonLabel : t("pages.player.seasons.lifetime")}</span>
        </div>
        {season && seasonGap ? <p className="player-card__note">{seasonGap}</p> : null}

        <div className="player-chart-grid">
          <div className="player-chart-panel player-chart-panel--wide">
            <h4><HistoryOutlined /> {t("pages.player.charts.recentForm")}</h4>
            {ofMatches(<PerformanceTrendChart items={matchItems} t={t} />)}
          </div>
          <div className="player-chart-panel">
            <h4><TrophyOutlined /> {t("pages.player.charts.placements")}</h4>
            {ofMatches(<PlacementDistributionChart items={matchItems} t={t} />)}
          </div>
          <div className="player-chart-panel">
            <h4><BarChartOutlined /> {t("pages.player.charts.maps")}</h4>
            {ofMatches(<MapPerformanceChart items={matchItems} t={t} />)}
          </div>
          <div className="player-chart-panel">
            <h4><BarChartOutlined /> {t("pages.player.charts.combat")}</h4>
            <ProgressBars items={combatBars} t={t} />
          </div>
          <div className="player-chart-panel">
            <h4><TrophyOutlined /> {t("pages.player.charts.results")}</h4>
            <ProgressBars items={resultBars} t={t} />
          </div>
          <div className="player-chart-panel player-chart-panel--wide">
            <h4><BarChartOutlined /> {t("pages.player.charts.damageByMode")}</h4>
            {modeRows.length ? <ProgressBars items={modeRows} t={t} /> : <div className="player-chart-empty">{t("pages.player.empty.chartModes")}</div>}
          </div>
        </div>
      </section>
    );
  };

  const renderRpCell = (match) => {
    const delta = match.rpDelta;
    if (delta?.kind === "exact") {
      const value = Number(delta.value) || 0;
      const tone = value > 0 ? "up" : value < 0 ? "down" : "zero";
      return (
        <div className={`player-rp-delta player-rp-delta--${tone}`}>
          <strong>{`${formatSignedRp(value)} RP`}</strong>
        </div>
      );
    }

    const tooltipKey = RP_TOOLTIP_KEYS[delta?.kind] || "pages.player.matches.rpTooltipDefault";
    const tooltipParams =
      delta?.kind === "group"
        ? { value: formatSignedRp(delta.value), count: delta.matches, matches: pluralUa(delta.matches, RP_MATCH_FORMS) }
        : undefined;
    return (
      <div className="player-rp-delta player-rp-delta--none">
        <span>
          {t("pages.player.matches.rp")}
          <Tooltip title={t(tooltipKey, tooltipParams)} mouseEnterDelay={0} trigger={["hover", "focus"]}>
            <QuestionCircleOutlined
              className="player-rp-delta__hint"
              aria-label={t("pages.player.matches.rpHint")}
              tabIndex={0}
            />
          </Tooltip>
        </span>
        <strong>—</strong>
      </div>
    );
  };

  const renderMatchesCard = () => {
    if (!matchItems.length) {
      return renderEmptyCard(
        t("pages.player.cards.recentMatches"),
        t(matchesUnknown ? "pages.player.unanswered.matches" : "pages.player.empty.matches")
      );
    }

    // Written once per card rather than per link: both match links carry the
    // same identity, and only the "/match/..." root has to stay a literal in
    // the source for navigationTargets.test.js to read it.
    const groupedRows = matchItems.filter((m) => m.rpDelta?.kind === "group").length;
    const rpSummary = rpSummaryLine(matchSummary.rankPoints, groupedRows, t);

    const matchQuery =
      `?accountId=${encodeURIComponent(data?.platformInfo?.platformUserId || "")}` +
      `&playerName=${encodeURIComponent(data?.platformInfo?.platformUserHandle || gameId || "")}`;

    return (
      <section className="player-card">
        <div className="player-card__head">
          <h3>{t("pages.player.cards.recentMatches")}</h3>
          <span>{t("pages.player.matches.last", { count: matchItems.length })}</span>
        </div>
        {missingMatches ? (
          <p className="player-card__note">{t("pages.player.unanswered.someMatches", { count: missingMatches })}</p>
        ) : null}

        <div className="player-card__meta">
          <div className="player-meta-badge">
            <span>{t("pages.player.stats.matchesPlayed")}</span>
            <strong>{matchSummary.total || matchItems.length}</strong>
          </div>
          <div className="player-meta-badge">
            <span>{t("pages.player.stats.wins")}</span>
            <strong>{matchSummary.wins || 0}</strong>
          </div>
          <div className="player-meta-badge">
            <span>{t("pages.player.stats.top10s")}</span>
            <strong>{matchSummary.top10s || 0}</strong>
          </div>
          <div className="player-meta-badge">
            <span>{t("pages.player.stats.avgDamage")}</span>
            <strong>{Math.round(Number(matchSummary.avgDamage || 0))}</strong>
          </div>
        </div>

        {rpSummary ? (
          <p className={`player-rp-summary player-rp-summary--${rpSummary.kind}`}>{rpSummary.text}</p>
        ) : null}

        <div className="player-card__divider" />

        <div className="player-match-list">
          {matchItems.map((match) => {
            const placeMeta = getPlacementMeta(match.placement);
            const isRanked = match.matchType === "competitive";
            const mates = (Array.isArray(match.teammates) ? match.teammates : []).filter((tm) => partyIds.has(tm.accountId));
            return (
            <article className={`player-match-item ${match.isWin ? "player-match-item--win" : ""}`} key={match.id}>
              <div className="player-match-item__main">
                <div>
                  <span className={`player-place-badge player-place-badge--${placeMeta.tier}`}>
                    <span className="player-place-badge__label">{t("pages.player.stats.place")}</span>
                    <span className="player-place-badge__value">{placeMeta.value ?? "—"}</span>
                  </span>
                  <span>{match.isWin ? t("pages.player.matches.chickenDinner") : formatMatchDate(match.createdAt, t)}</span>
                </div>
                <div>
                  <b>{match.mapName}</b>
                  <span>
                    {translateModeLabel(match.gameModeLabel, t)}
                    {isRanked ? <span className="player-ranked-chip">{t("pages.player.matches.ranked")}</span> : null}
                    {/* The region lives only in the telemetry, so it arrives
                        with the deferred extras rather than with the match. */}
                    {matchRegions[match.id] ? (
                      <span
                        className="player-match-region"
                        title={`${t("pages.match.serverLabel")}: ${matchRegions[match.id].toUpperCase()}`}
                      >
                        {matchRegions[match.id].toUpperCase()}
                      </span>
                    ) : null}
                  </span>
                </div>
              </div>

              <div className={`player-match-stats ${isRanked ? "player-match-stats--ranked" : ""}`}>
                <div>
                  <span>{t("pages.player.stats.kills")}</span>
                  <strong>{match.kills}</strong>
                  {/* Rank by kills inside the lobby. It rides in this cell
                      rather than in one of its own: the grid's column count is
                      hard-wired in the stylesheet and in three media queries. */}
                  {match.killPlace ? (
                    <small className="player-match-stats__rank">
                      {match.lobbySize ? `#${match.killPlace} / ${match.lobbySize}` : `#${match.killPlace}`}
                    </small>
                  ) : null}
                </div>
                <div><span>{t("pages.player.stats.damage")}</span><strong>{match.damage}</strong></div>
                <div><span>{t("pages.player.stats.assists")}</span><strong>{match.assists}</strong></div>
                <div><span>{t("pages.player.stats.dbnos")}</span><strong>{match.dbnos}</strong></div>
                <div><span>{t("pages.player.stats.survived")}</span><strong>{match.survivalTimeLabel && localUnits(match.survivalTimeLabel)}</strong></div>
                <div><span>{t("pages.player.stats.longest")}</span><strong>{localUnits(`${match.longestKill}m`)}</strong></div>
                {isRanked ? renderRpCell(match) : null}
              </div>

              {mates.length ? (
                <div className="player-match-teammates">
                  <span className="player-match-teammates__label">
                    {t("pages.player.matches.party")}
                    {/* The hint names the rule that chose these names. */}
                    <Tooltip
                      title={t(mates.some((tm) => overlapByAccount.has(tm.accountId))
                        ? "pages.player.matches.partyHint"
                        : "pages.player.matches.partyHintFallback")}
                      mouseEnterDelay={0}
                      trigger={["hover", "focus"]}
                    >
                      <QuestionCircleOutlined
                        className="player-match-teammates__hint"
                        aria-label={t("pages.player.matches.partyHintLabel")}
                        tabIndex={0}
                      />
                    </Tooltip>
                  </span>
                  <span className="player-match-teammates__names">
                    {mates.map((tm) => {
                      // Hoisted rather than called inline so that
                      // navigationTargets.test.js can vouch for it by name,
                      // exactly as the squad card does.
                      const to = profilePath(platform, tm.name, tm.accountId);
                      const hint = t("pages.player.matches.partyMateHint", {
                        name: tm.name,
                        kills: tm.kills,
                        damage: tm.damage,
                      });
                      return (
                        <span
                          className={`player-match-teammates__mate${to ? "" : " player-match-teammates__mate--plain"}`}
                          key={tm.accountId || tm.name}
                        >
                          {/* Ids are available here, so the bot guard applies:
                              a squad filled by AI has no profiles to open. */}
                          {to ? (
                            <Link className="profile-link" to={to} title={hint}>{tm.name}</Link>
                          ) : (
                            <span title={hint}>{tm.name}</span>
                          )}
                        </span>
                      );
                    })}
                  </span>
                </div>
              ) : null}

              <div className="player-match-item__links">
                <Link
                  className="player-match-item__lobby"
                  to={`/match/${platform}/${encodeURIComponent(match.id)}/replay${matchQuery}&tab=scoreboard`}
                >
                  {t("pages.player.matches.lobby")}
                </Link>
                {/* A replay is drawn on a map; the arenas have none here. */}
                {!match.rawMapName || MAP_META[match.rawMapName] ? (
                  <Link
                    className="player-match-item__replay"
                    to={`/match/${platform}/${encodeURIComponent(match.id)}/replay${matchQuery}`}
                    onMouseEnter={preloadMatchPage}
                    onFocus={preloadMatchPage}
                    onTouchStart={preloadMatchPage}
                  >
                    {t("pages.replay.open")}
                  </Link>
                ) : null}
              </div>
            </article>
            );
          })}
        </div>
      </section>
    );
  };

  const modeLifetimeSection = renderModeSection(
    t("pages.player.cards.byModePeriod", { period: t("pages.player.seasons.lifetime") }),
    lifetimeModes,
    t("pages.player.scope.normalOnly")
  );
  const modeSeasonSection = season ? renderModeSection(t("pages.player.cards.byModePeriod", { period: seasonLabel }), seasonModes) : null;
  const reportSummary = reportsData?.summary || {};
  const reportItems = Array.isArray(reportsData?.encounters) ? reportsData.encounters : [];
  const filteredReportItems =
    reportsFilter === "all" ? reportItems : reportItems.filter((item) => item.type === reportsFilter);

  const renderReportsCard = () => {
    // Clips that are here stay, whatever becomes of the request for newer ones.
    if (!reportItems.length) {
      if (reportsStatus === "ready") {
        return renderEmptyCard(t("pages.player.tabs.reports"), t("pages.player.empty.reports"));
      }
      if (reportsStatus === "failed") {
        return renderEmptyCard(t("pages.player.tabs.reports"), t("pages.player.reports.fetchError"), {
          action: <Button size="small" onClick={() => reportsDispatch({ type: "again" })}>{t("pages.playerError.retry")}</Button>,
        });
      }
      return (
        <section className="player-card player-card--empty">
          <div className="player-empty">
            <Spin indicator={<LoadingOutlined style={{ fontSize: 26, color: "#fde82b" }} spin />} />
          </div>
        </section>
      );
    }

    return (
      <section className="player-card">
        <div className="player-card__head">
          <h3>{t("pages.player.tabs.reports")}</h3>
          <div className="player-card__controls">
            <Select
              size="small"
              className="player-season-select"
              value={reportsFilter}
              aria-label={t("pages.player.reports.filter")}
              options={REPORT_FILTER_OPTIONS.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))}
              onChange={(value) => reportsDispatch({ type: "setFilter", filter: value })}
            />
          </div>
        </div>
        {reportsStatus === "failed" ? <p className="player-card__note">{t("pages.player.reports.notUpdated")}</p> : null}

        <div className="player-card__meta">
          <div className="player-meta-badge">
            <span>{t("pages.player.reports.totalEvents")}</span>
            <strong>{reportSummary.total || 0}</strong>
          </div>
          <div className="player-meta-badge">
            <span>{t("pages.player.stats.kills")}</span>
            <strong>{reportSummary.kills || 0}</strong>
          </div>
          <div className="player-meta-badge">
            <span>{t("pages.player.stats.deaths")}</span>
            <strong>{reportSummary.deaths || 0}</strong>
          </div>
        </div>

        <div className="player-card__divider" />

        <div className="player-report-list">
          {filteredReportItems.map((item) => (
            <article className={`player-report-item player-report-item--${item.type || "other"}`} key={item.id}>
              <div className="player-report-item__head">
                <span className={`player-report-badge ${getReportTypeClass(item.type)}`}>
                  {getReportTypeLabel(item.type, t)}
                </span>
                <span className="player-report-date">
                  {formatReportDate(item.timeEvent, item.dateLabel || t("pages.player.common.unknownTime"))}
                </span>
              </div>

              {/* pubg.report answers with names and no account ids, so the
                  bot guard has nothing to check here and a bot's name links to
                  a "not found" page. Every other list on the site uses the
                  guarded path; this is the one that cannot. */}
              <div className="player-report-item__line">
                <ReportName name={item.killer} platform={platform} t={t} />
                <span>{t("pages.player.reports.vs")}</span>
                <ReportName name={item.victim} platform={platform} t={t} />
              </div>

              <div className="player-report-meta">
                <span>{translateModeLabel(item.mode, t) || t("pages.player.reports.noMode")}</span>
                <span>{item.map || t("pages.player.reports.noMap")}</span>
                <span>{localUnits(`${Number(item.distance || 0)}m`)}</span>
                <span>{item.timeDiff || "--:--:--"}</span>
              </div>

              <div className="player-report-actions">
                {item?.links?.clip ? (
                  <a href={item.links.clip} target="_blank" rel="noreferrer noopener" className="player-link-button">
                    {t("pages.player.reports.openClip")}
                  </a>
                ) : null}
                {item?.links?.twitch ? (
                  <a
                    href={item.links.twitch}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="player-link-button player-link-button--alt"
                  >
                    {t("pages.player.reports.openVod")}
                  </a>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      </section>
    );
  };

  const tabItems = [
    {
      key: "overview",
      label: t("pages.player.tabs.overview"),
      children: (
        <>
          <SeasonRecap
            season={season || (rankUnknown && activeSeasonId
              ? { id: activeSeasonId, isCurrentSeason: activeSeasonId === data?.currentSeasonId }
              : null)}
            unanswered={rankUnknown}
            seasons={seasons}
            playerName={data?.platformInfo?.platformUserHandle || gameId}
            platform={data?.platformInfo?.platformSlug || platform}
            onOpenSeason={(id) => fetchData(id)}
          />
          {renderStatCard(t("pages.player.cards.lifetimeOverview"), stats, t("pages.player.scope.normalOnly"))}
        </>
      ),
    },
    {
      key: "season",
      label: t("pages.player.tabs.season"),
      children: renderSeasonCard(),
    },
    {
      key: "modes",
      label: t("pages.player.tabs.modes"),
      children:
        modeLifetimeSection || modeSeasonSection ? (
          <>
            <section className="player-card">
              <div className="player-card__head">
                <h3>{t("pages.player.cards.modesComparison")}</h3>
                <span>{season ? seasonLabel : t("pages.player.seasons.lifetime")}</span>
              </div>
              {season && seasonGap ? <p className="player-card__note">{seasonGap}</p> : null}
              <Suspense fallback={<ChartFallback />}>
                <ModesRadarChart modes={season ? seasonModes : lifetimeModes} t={t} />
              </Suspense>
            </section>
            {modeLifetimeSection}
            {modeSeasonSection}
          </>
        ) : (
          renderEmptyCard(t("pages.player.cards.byMode"), t("pages.player.empty.modes"))
        ),
    },
    {
      key: "charts",
      label: t("pages.player.tabs.charts"),
      children: renderChartsCard(),
    },
    {
      key: "matches",
      label: t("pages.player.stats.matchesPlayed"),
      children: renderMatchesCard(),
    },
    {
      key: "maps",
      label: t("pages.maps.tab"),
      children: matchesUnknown ? renderEmptyCard(t("pages.maps.tab"), t("pages.player.unanswered.matches")) : (
        <MapsTab
          matches={matchItems}
          shard={platform}
          accountId={data?.platformInfo?.platformUserId || null}
          playerName={data?.platformInfo?.platformUserHandle || gameId}
        />
      ),
    },
    {
      key: "weapons",
      label: t("pages.weapons.tab"),
      children: renderWeaponsCard(),
    },
    {
      key: "squad",
      label: t("pages.squad.tab"),
      children: renderSquadCard(),
    },
    {
      key: "reports",
      label: t("pages.player.tabs.reports"),
      children: renderReportsCard(),
    },
  ];

  return (
    <div className="playerpage playerpage--compact" ref={pageRef}>
      <div className="playerpage-buttons">
        <ProfileAge asOf={data?.asOf} nextUpdateAt={data?.nextUpdateAt} stale={data?.stale === true} />
        <Button type="link" icon={<SyncOutlined />} size="small" onClick={handleUpdate}>
          {t("other.words.update")}
        </Button>
        <Button
          type="link"
          icon={isFavorited ? <HeartFilled /> : <HeartOutlined />}
          size="small"
          loading={favoriteLoading}
          className={isFavorited ? "is-active" : ""}
          onClick={handleToggleFavorite}
        >
          {isFavorited ? t("other.words.removeFavorite") : t("other.words.addFavorite")}
        </Button>
        <Button
          type="link"
          icon={<VideoCameraOutlined />}
          size="small"
          onClick={async () => {
            const language = getLanguage() === "ua" ? "?lang=ua" : "";
            const url = `${window.location.origin}/overlay/${platform}/${encodeURIComponent(gameId)}${language}`;
            try {
              await navigator.clipboard.writeText(url);
              openNotification("success", t("pages.overlay.copyTitle"), url);
            } catch (_e) {
              window.prompt(t("pages.overlay.copyFallback"), url);
            }
          }}
        >
          {t("pages.overlay.copyButton")}
        </Button>
        <Button
          type="link"
          icon={<ShareAltOutlined />}
          size="small"
          onClick={async () => {
            const apiBase = resolveAbsoluteApiUrl();
            const url = `${apiBase}/player/${platform}/${encodeURIComponent(gameId)}/card.png`;
            try {
              await navigator.clipboard.writeText(url);
              openNotification("success", t("pages.shareCard.copyTitle"), url);
              window.open(url, "_blank", "noopener,noreferrer");
            } catch (_e) {
              window.open(url, "_blank", "noopener,noreferrer");
            }
          }}
        >
          {t("pages.shareCard.button")}
        </Button>
      </div>

      <section className={`player-card player-card--header player-card--tier-${String(headerRankedInfo?.tier || "unranked").toLowerCase()}`}>
        <div className="player-hero-rank">
          {rankUnknown ? (
            <QuestionCircleOutlined className="player-hero-rank__badge player-hero-rank__badge--unknown" aria-label={rankTitle} />
          ) : (
            <img
              src={rankBadgeUrl}
              onError={(e) => {
                e.currentTarget.onerror = null;
                e.currentTarget.src = "/images/ranks/opgg/unranked.webp";
              }}
              alt={rankTitle}
              className="player-hero-rank__badge"
            />
          )}
          <div className="player-hero-rank__progress">
            {pastSeasonLabel ? <div className="player-rank-progress__season">{pastSeasonLabel}</div> : null}
            <div className="player-rank-progress__path">
              <span>{rankProgress.leftLabel}</span>
              {rankProgress.rightLabel ? <ArrowRightOutlined /> : null}
              {rankProgress.rightLabel ? <strong>{rankProgress.rightLabel}</strong> : null}
            </div>
            <div className="player-rank-progress__track">
              <span style={{ width: `${rankProgress.progress}%` }} />
            </div>
            <div className="player-rank-progress__details">
              {rankProgress.pointsLabel ? <strong>{rankProgress.pointsLabel}</strong> : null}
              <span>{rankProgress.remainingLabel || rankProgress.detail}</span>
            </div>
            {/* Nothing unless the census has a sample for the season on
                screen and this player has a ranked reading in it. */}
            {awaitsStanding ? (
              <div className="player-rank-standing">
                {standingRoom}
                <div>{standing}</div>
              </div>
            ) : standing}
          </div>
        </div>

        <div className="player-hero-main">
          <div className="player-identity player-identity--minimal">
            <div className="player-identity__meta">
              <div className="player-identity__name">
                {isAccountIdentifier(data?.platformInfo?.platformUserHandle)
                  ? t("pages.favorites.nameless")
                  : data?.platformInfo?.platformUserHandle || t("pages.player.common.unknown")}
              </div>
              <div className="player-identity__badges">
                <span>{(data?.platformInfo?.platformSlug || platform || "steam").toUpperCase()}</span>
                {pastSeasonLabel ? <span>{pastSeasonLabel}</span> : null}
                <span>{rankTitle}</span>
                {headerRankPlacement ? <span>{headerRankPlacement}</span> : null}
                {clan?.tag ? <span>[{clan.tag}]</span> : null}
                {hasBanWarning ? <span className="is-danger">{banLabel}</span> : null}
              </div>
              {survivalMasteryTier ? (
                <div className="player-mastery-chip">
                  <img
                    src={survivalMasteryTier.iconUrl}
                    alt={survivalMasteryTier.label}
                    onError={(e) => {
                      const usedFallback = e.currentTarget.dataset.fallbackApplied === "1";
                      if (usedFallback) return;
                      e.currentTarget.dataset.fallbackApplied = "1";
                      e.currentTarget.src = "/images/mastery/SM_tier_1.png";
                    }}
                  />
                  <div>
                    <span>{t("pages.player.mastery.survival")}</span>
                    <strong>
                      {t("pages.player.mastery.tier", { tier: survivalMasteryTier.tier })}
                      {survivalMastery?.level ? ` - ${t("pages.player.mastery.level", { level: survivalMastery.level })}` : ""}
                    </strong>
                  </div>
                </div>
              ) : <div className="player-mastery-chip player-mastery-chip--space" />}
            </div>
          </div>

          <div className="player-quick">
            <p className="player-quick__scope">{t("pages.player.scope.lifetime")}</p>
            <div className="player-quick-grid">
              {quickStats.map((item) => (
                <div key={item.key} className="player-quick-stat">
                  <span className="player-quick-stat__label">{t(item.labelKey)}</span>
                  <span className="player-quick-stat__value">{item.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <SinceLastVisit data={data} />

      <PcLauncherHint
        platform={data?.platformInfo?.platformSlug || platform}
        accountId={data?.platformInfo?.platformUserId}
        playerName={data?.platformInfo?.platformUserHandle || gameId}
        hasRecentMatches={matchItems.length > 0 || matchesUnknown}
      />

      <Tabs className="player-tabs" activeKey={activeTabKey} onChange={showTab} items={tabItems} />
    </div>
  );
};

export default translate(PlayerPage);

