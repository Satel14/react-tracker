import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Alert, Button, Popover, Slider, Segmented, Tabs } from "antd";
import { translate } from "react-switch-lang";
import ReplayStage from "../component/charts/ReplayStage";
import ReplayPaneSkeleton from "../component/skeletons/ReplayPaneSkeleton";
import MatchScoreboardSkeleton from "../component/skeletons/MatchScoreboardSkeleton";
import MatchAnalysisSkeleton from "../component/skeletons/MatchAnalysisSkeleton";
import ReplayRoster from "../component/charts/ReplayRoster";
import MatchScoreboard from "../component/match/MatchScoreboard";
import KillsPane from "../component/match/KillsPane";
import DamageBreakdown from "../component/match/DamageBreakdown";
import LoadoutPanel from "../component/match/LoadoutPanel";
import CombatTimeline from "../component/match/CombatTimeline";
import { getMatchReplay, getMatchAnalysis } from "../api/player";
import { useReplayClock } from "../component/charts/useReplayClock";
import { rosterAt } from "../component/charts/replayEngine";
import { formatClock as fmt } from "../helpers/formatClock";
import { decodeReplay } from "../helpers/replayModel";
import { buildFeedEvents } from "../helpers/replayFeed";
import ReplayOverlays from "../component/charts/ReplayOverlays";
import { LAYER_KEYS, readLayerPrefs, writeLayerPrefs } from "../helpers/replayPrefs";
import { teamColor } from "../component/charts/replaySprites";

const SPEEDS = [1, 2, 4, 8, 16];
// Three of the map's team colours: an enemy has no colour of his own, his team has.
const ENEMY_COLOURS = `conic-gradient(${[2, 6, 11].map((i, n) => `${teamColor(i)} ${n * 120}deg ${(n + 1) * 120}deg`).join(", ")})`;
// A dozen things can be on the canvas at once and none of them is
// self-explanatory. The swatch classes are styled to match what the canvas
// paints, so the legend is the one place a viewer can learn the encoding.
const LEGEND = [
  { key: "legendFocal", cls: "is-focal" },
  { key: "legendEnemy", cls: "is-enemy", background: ENEMY_COLOURS },
  { key: "legendKnocked", cls: "is-knocked" },
  { key: "legendDead", cls: "is-dead" },
  { key: "legendVehicle", cls: "is-vehicle" },
  { key: "legendParachute", cls: "is-parachute" },
  { key: "legendShot", cls: "is-shot" },
  { key: "legendThrow", cls: "is-throw" },
  { key: "legendThrowHit", cls: "is-throw-hit" },
  { key: "legendDamage", cls: "is-damage" },
  { key: "legendKill", cls: "is-kill" },
  { key: "legendCrate", cls: "is-crate" },
  { key: "legendFlight", cls: "is-flight" },
  { key: "legendBlueZone", cls: "is-blue-zone" },
  { key: "legendNextZone", cls: "is-next-zone" },
  { key: "legendHazard", cls: "is-hazard" },
];

const LAYER_LABEL = {
  shots: "layerShots", landings: "layerLandings", flight: "layerFlight",
  packages: "layerPackages", specialZones: "layerZones", healthArcs: "layerHealth",
  damage: "layerDamage", throwables: "layerThrowables",
};
const INITIAL = { loading: false, error: null, data: null };

// The active tab lives in the query string so a link can point at one -- the
// Recent Matches card links straight to the scoreboard. Anything not on this
// list opens the replay rather than handing Tabs a key it has no pane for.
const TAB_KEYS = ["replay", "scoreboard", "kills", "damage", "timeline", "loadout"];

function reducer(state, action) {
  switch (action.type) {
    case "start": return { ...state, loading: true, error: null };
    case "ok": return { loading: false, error: null, data: action.data };
    case "err": return { loading: false, error: action.error, data: null };
    default: return state;
  }
}

const MatchReplayPage = ({ t }) => {
  const { platform, matchId } = useParams();
  const [search, setSearch] = useSearchParams();
  const accountId = search.get("accountId");
  const playerName = search.get("playerName");
  const backTo =
    playerName || accountId
      ? `/player/${platform}/${encodeURIComponent(playerName || accountId)}`
      : "/";
  const [{ loading, error, data }, dispatch] = useReducer(reducer, INITIAL);
  // react-switch-lang's translate HOC builds a fresh `t` on every render and
  // re-renders whenever anything above it does (its index.js:150). Listing it
  // as an effect dependency therefore re-runs that effect constantly; held in
  // a ref, the error strings stay current without dragging the fetch with them.
  const tRef = useRef(t);
  tRef.current = t;
  const [focusedAccountId, setFocusedAccountId] = useState(null);
  const urlTab = search.get("tab");
  const tab = TAB_KEYS.includes(urlTab) ? urlTab : "replay";
  // Replaces rather than pushes: five tabs would otherwise bury the profile the
  // viewer came from under a stack of tab switches.
  const setTab = (next) => {
    const params = new URLSearchParams(search);
    params.set("tab", next);
    setSearch(params, { replace: true });
  };
  const [analysis, setAnalysis] = useState({ loading: false, error: null, data: null });
  const [wantAnalysis, setWantAnalysis] = useState(false);
  const stageRef = useRef(null);
  // The map and its controls: what goes fullscreen, and where their popups open.
  const playerRef = useRef(null);
  const inPlayer = () => playerRef.current || document.body;
  const [follow, setFollow] = useState(true);
  // A drag on the map switches Follow off, and choosing a player then switches it
  // back on. Switched off by the button, it stays off.
  const freedByDrag = useRef(false);
  const onFollowChange = useCallback((on) => {
    freedByDrag.current = !on;
    setFollow(on);
  }, []);
  const selectPlayer = useCallback((id) => {
    setFocusedAccountId(id);
    if (id && freedByDrag.current) onFollowChange(true);
  }, [onFollowChange]);
  // The stage reads these every frame out of its own ref; this copy only drives
  // the checkboxes, so a toggle costs one render of the control bar, not of the
  // animation.
  const [layers, setLayers] = useState(readLayerPrefs);
  // Read by the popover trigger, so a layer turned off is visible without
  // opening it.
  const layersOn = LAYER_KEYS.filter((key) => layers[key]).length;
  // Persist outside the updater: React may call an updater twice (StrictMode,
  // and any re-render it decides to discard), and a storage write is a side
  // effect that must happen once.
  const toggleLayer = (key) => {
    const next = { ...layers, [key]: !layers[key] };
    setLayers(next);
    writeLayerPrefs(next);
  };
  // duration is wall-clock seconds from the match record; endTime is the
  // in-game span, 5-19 s shorter on every real match because the two clocks
  // drift. A legacy payload carries no endTime, so duration still backs it.
  const span = data?.endTime || data?.duration || 0;
  const clock = useReplayClock(span);
  const { toggle } = clock;
  // Whole seconds, not the raw 10 Hz publish tick: health and the knocked flag
  // come from 10 s telemetry samples and deaths land on whole seconds, so a
  // finer key recomputes the roster and re-renders ~100 team-card buttons
  // nine times out of ten for an identical result.
  const rosterT = Math.floor(clock.displayT);
  const roster = useMemo(
    () => (data ? rosterAt(data.players, data.kills, rosterT) : []),
    [data, rosterT]
  );

  // Merged and resolved once per match, not per frame: the overlay windows it
  // against the playhead itself. Keyed on `data` rather than on rosterT for
  // exactly that reason -- nothing here depends on the clock.
  const feedEvents = useMemo(
    () => (data ? buildFeedEvents(data.kills, data.knocks, data.players) : []),
    [data]
  );

  // A control clicked with the mouse keeps the focus and would take the next Space or
  // arrow for itself. The keyboard's own focus is :focus-visible and stays.
  useEffect(() => {
    const onClick = (e) => {
      if (e.detail === 0) return;
      setTimeout(() => {
        const el = document.activeElement;
        if (el?.closest?.(".match-replay") && !el.matches(":focus-visible")) el.blur();
      }, 0);
    };
    window.addEventListener("click", onClick, true);
    return () => window.removeEventListener("click", onClick, true);
  }, []);

  // One keyboard owner for the whole replay, on window. The stage used to hold
  // half the bindings on its own div, so they only worked once the user had
  // clicked the map -- while the hint advertising them is printed page-wide --
  // and stopped again the moment focus moved to a control or into fullscreen.
  useEffect(() => {
    if (tab !== "replay") return undefined;
    const onKey = (e) => {
      const el = e.target;
      const tag = el && el.tagName;
      const inside = (selector) => typeof el?.closest === "function" && !!el.closest(selector);
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el && el.isContentEditable)) return;
      // Leave browser and OS chords alone: Alt+Left is Back, Ctrl+R reloads.
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const core = clock.clockRef.current;
      if (!core) return;
      // core.seek always pauses, which a scrubber drag wants and a nudge does not.
      const seekBy = (d) => {
        const wasPlaying = core.playing;
        core.seek(core.t + d);
        // At the very end play() would start the match over.
        if (wasPlaying && core.t < core.duration) core.play();
        clock.publish();
      };
      const step = e.shiftKey ? 30 : 5;
      switch (e.code) {
        case "Space":
          // A focused control owns its own Space.
          if (inside("button, [role='button'], [role='tab']")) return;
          e.preventDefault();
          if (!e.repeat) toggle();
          return;
        case "ArrowRight":
        case "ArrowLeft":
          // On a tab the arrows lead to the next tab.
          if (inside("[role='tab']")) return;
          e.preventDefault();
          seekBy(e.code === "ArrowRight" ? step : -step);
          return;
        case "Home":
        case "End":
          if (!inside("[role='slider']")) return;
          e.preventDefault();
          clock.seek(e.code === "Home" ? 0 : core.duration);
          return;
        // One telemetry tick: positions arrive every 10 s, so a smaller step
        // just re-renders the same interpolated frame.
        case "Period": seekBy(10); return;
        case "Comma": seekBy(-10); return;
        case "KeyF": stageRef.current?.toggleFullscreen(); return;
        case "KeyR": stageRef.current?.resetView(); return;
        default: {
          // e.code, not e.key: on the Ukrainian layout this app is translated
          // into, e.key for F is "ф" and for R is "к".
          const digit = /^(Digit|Numpad)([0-4])$/.exec(e.code);
          if (digit) clock.setSpeed(SPEEDS[Number(digit[2])]);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, toggle, clock]);

  useEffect(() => {
    let cancelled = false;
    dispatch({ type: "start" });
    getMatchReplay(matchId, platform, accountId, playerName)
      .then((res) => {
        if (cancelled) return;
        const payload = res?.data ? decodeReplay(res.data) : null;
        if (payload && Array.isArray(payload.players)) {
          dispatch({ type: "ok", data: payload });
          // You arrive here from your own profile, so start on yourself rather
          // than making the viewer hunt for their dot among sixty. Only on
          // load: after that, null means "the viewer deselected".
          setFocusedAccountId(payload.focalAccountId ?? null);
        }
        else dispatch({ type: "err", error: res?.message || tRef.current("pages.replay.errorUnavailable") });
      })
      .catch((e) => {
        if (!cancelled) dispatch({ type: "err", error: e?.message || tRef.current("pages.replay.errorGeneric") });
      });
    return () => { cancelled = true; };
  }, [matchId, platform, accountId, playerName]);

  // Mark analysis as wanted the first time a non-replay tab is opened.
  useEffect(() => {
    if (tab !== "replay") setWantAnalysis(true);
  }, [tab]);

  // Reset when the match/focal identity changes; re-arm analysis if a
  // non-replay tab is already active so the new match re-fetches.
  useEffect(() => {
    setWantAnalysis(tab !== "replay");
    setAnalysis({ loading: false, error: null, data: null });
    // The clock and the selection outlive a client-side navigation, so without
    // this a new match opens at the previous one's playhead with a player from
    // the previous lobby still highlighted.
    setFocusedAccountId(null);
    clock.clockRef.current?.seek(0);
    clock.publish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId, platform, accountId, playerName]);

  // Fetch analysis once wanted; keyed on match identity, NOT on tab, so
  // switching between analysis tabs never cancels or refetches it.
  useEffect(() => {
    if (!wantAnalysis) return;
    let cancelled = false;
    setAnalysis({ loading: true, error: null, data: null });
    getMatchAnalysis(matchId, platform, accountId, playerName)
      .then((res) => {
        if (cancelled) return;
        const payload = res?.data || null;
        if (payload && payload.scoreboard) setAnalysis({ loading: false, error: null, data: payload });
        else setAnalysis({ loading: false, error: res?.message || t("pages.match.error"), data: null });
      })
      .catch((e) => {
        if (!cancelled) setAnalysis({ loading: false, error: e?.message || t("pages.match.error"), data: null });
      });
    return () => { cancelled = true; };
  }, [wantAnalysis, matchId, platform, accountId, playerName, t]);

  const renderReplay = () => (
    <>
      <div className="match-replay__layout" ref={playerRef}>
        <div className="match-replay__stage">
          <ReplayStage
            ref={stageRef}
            data={data}
            clockRef={clock.clockRef}
            publish={clock.publish}
            focusedAccountId={focusedAccountId}
            onSelect={selectPlayer}
            mapLabel={data.mapName}
            layers={layers}
            follow={follow}
            onFollowChange={onFollowChange}
            fullscreenRef={playerRef}
            fullscreenLabel={t("pages.replay.fullscreen")}
            exitFullscreenLabel={t("pages.replay.exitFullscreen")}
          >
            <ReplayOverlays
              rows={roster}
              phases={data.phases}
              t={t}
              displayT={clock.displayT}
              speed={clock.speed}
              focalTeamId={data.focalTeamId ?? null}
              feed={feedEvents}
              platform={platform}
            />
          </ReplayStage>
          <p className="match-replay__hint">{t("pages.replay.stageHint")}</p>
          <p className="match-replay__shortcuts">{t("pages.replay.shortcuts")}</p>
        </div>
        <div className="match-replay__controls">
          <Button onClick={clock.toggle}>
            {clock.playing ? t("pages.replay.pause") : t("pages.replay.play")}
          </Button>
          {/* keyboard: the window handler above moves it by the steps the hint names. */}
          <Slider
            className="match-replay__scrubber"
            min={0}
            max={span}
            value={Math.floor(clock.displayT)}
            onChange={clock.seek}
            keyboard={false}
            ariaLabelForHandle={t("pages.replay.scrubber")}
            ariaValueTextFormatterForHandle={fmt}
            tooltip={{ formatter: (v) => fmt(v), getPopupContainer: inPlayer }}
          />
          <span className="match-replay__time">{fmt(clock.displayT)} / {fmt(span)}</span>
          <span className="match-replay__speed-label">{t("pages.replay.speed")}</span>
          <Segmented
            value={clock.speed}
            onChange={clock.setSpeed}
            options={SPEEDS.map((s) => ({ value: s, label: `${s}×` }))}
          />
          {/* Both this and the R shortcut re-fit the camera and nothing else.
              It used to remount the stage, which also threw away the loaded
              high-res raster and the sprite atlas -- a visible blink for an
              action labelled the same as a shortcut that did neither. */}
          <Button
            onClick={() => { freedByDrag.current = false; setFollow((on) => !on); }}
            aria-pressed={follow}
            title={t("pages.replay.followHint")}
          >
            {t("pages.replay.follow")}
          </Button>
          <Button onClick={() => stageRef.current?.resetView()}>{t("pages.replay.resetView")}</Button>
          {/* One trigger instead of two page rows. They stacked 8 toggles and 14
              legend items above the roster -- 30 elements of chrome in 107 px --
              and both describe the same thing: what the canvas is painting. It
              sits in the controls row so it inherits the accent button styling
              those already have, rather than duplicating that rule.

              rootClassName is load-bearing: antd's popover surface is white by
              default and this app never themed it, so without it the panel
              renders white with white-on-white toggles. Measured in the browser,
              not guessed -- jsdom has no cascade to catch it.

              Plain "top" is the one placement antd shifts back onto the screen;
              the corner ones can only flip, and neither corner fits on a phone. */}
          <Popover
            trigger="click"
            placement="top"
            getPopupContainer={inPlayer}
            rootClassName="match-replay__pop"
            content={(
              <div className="match-replay__layers-pop">
                <div className="match-replay__layers">
                  {LAYER_KEYS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      className={`match-replay__layer${layers[key] ? " is-on" : ""}`}
                      aria-pressed={!!layers[key]}
                      onClick={() => toggleLayer(key)}
                    >
                      {t(`pages.replay.${LAYER_LABEL[key]}`)}
                    </button>
                  ))}
                </div>
                <div className="match-replay__legend">
                  <span className="match-replay__legend-title">{t("pages.replay.legend")}</span>
                  {LEGEND.map((item) => (
                    <span key={item.key} className="match-replay__legend-item">
                      <span
                        className={`match-replay__swatch ${item.cls}`}
                        style={item.background ? { background: item.background } : undefined}
                        aria-hidden="true"
                      />
                      {t(`pages.replay.${item.key}`)}
                    </span>
                  ))}
                </div>
              </div>
            )}
          >
            <Button className="match-replay__layers-trigger">
              {t("pages.replay.layers")}
              {/* Only when something is off: a hidden toggle must not hide the
                  fact that a layer was turned off, or a blank map reads as a bug. */}
              {layersOn < LAYER_KEYS.length ? (
                <span className="match-replay__layers-count">
                  {t("pages.replay.layersSome", { on: layersOn, of: LAYER_KEYS.length })}
                </span>
              ) : null}
            </Button>
          </Popover>
        </div>
      </div>
      <ReplayRoster
        rows={roster}
        focusedAccountId={focusedAccountId}
        onSelect={selectPlayer}
        platform={platform}
        t={t}
      />
    </>
  );

  // The skeleton is per pane, not per page: the four analysis tabs differ by a
  // square kill map and a seven-column table, so one shared placeholder could
  // only ever match the shape of one of them.
  const renderAnalysisPane = (skeleton, child) => {
    if (analysis.loading) return skeleton;
    if (analysis.error) return <Alert type="error" message={analysis.error} showIcon />;
    if (!analysis.data) return null;
    return child(analysis.data);
  };

  // The replay's loading and error states belong to the replay pane, not to the
  // page: the scoreboard and the kill feed are built from the match record while
  // the replay is decoded from telemetry, so they are separate legs that fail
  // separately. Gating the whole page on the replay made a link straight to the
  // scoreboard wait for a telemetry decode it never displays -- and report the
  // replay's failure as if the scoreboard were the thing that broke.
  const renderReplayPane = () => {
    if (loading && !data) {
      return <ReplayPaneSkeleton label={t("pages.replay.loading")} />;
    }
    if (error) return <Alert type="error" message={error} showIcon />;
    if (!data) return null;
    return renderReplay();
  };

  const tabItems = [
        { key: "replay", label: t("pages.match.tabReplay"), children: tab === "replay" ? renderReplayPane() : null },
        {
          key: "scoreboard",
          label: t("pages.match.tabScoreboard"),
          children: renderAnalysisPane(
            <MatchScoreboardSkeleton label={t("pages.match.loading")} />,
            (a) => <MatchScoreboard scoreboard={a.scoreboard} platform={platform} t={t} />
          ),
        },
        {
          key: "kills",
          label: t("pages.match.tabKills"),
          children: renderAnalysisPane(
            <MatchAnalysisSkeleton tab="kills" label={t("pages.match.loading")} />,
            (a) => (
              <KillsPane
                kills={a.killFeed}
                rawMapName={a.rawMapName}
                duration={a.duration}
                platform={platform}
                t={t}
              />
            )
          ),
        },
        {
          key: "damage",
          label: t("pages.match.tabDamage"),
          children: renderAnalysisPane(
            <MatchAnalysisSkeleton tab="damage" label={t("pages.match.loading")} />,
            (a) => <DamageBreakdown damage={a.damage} meds={a.meds} throws={a.throws} environment={a.environment} focalPresent={!!a.focalAccountId} t={t} />
          ),
        },
        {
          key: "timeline",
          label: t("pages.match.tabTimeline"),
          children: renderAnalysisPane(
            <MatchAnalysisSkeleton tab="timeline" label={t("pages.match.loading")} />,
            (a) => <CombatTimeline timeline={a.timeline} focalPresent={!!a.focalAccountId} t={t} />
          ),
        },
        {
          key: "loadout",
          label: t("pages.match.tabLoadout"),
          children: renderAnalysisPane(
            <MatchAnalysisSkeleton tab="loadout" label={t("pages.match.loading")} />,
            (a) => <LoadoutPanel loadout={a.loadout} focalPresent={!!a.focalAccountId} t={t} />
          ),
        },
  ];

  // Region and weather exist nowhere in the match record -- they are read out of
  // the telemetry this page already holds, so they cost nothing extra here.
  const matchMeta = [
    data?.region ? `${t("pages.match.serverLabel")}: ${String(data.region).toUpperCase()}` : null,
    data?.weather ? `${t("pages.match.weatherLabel")}: ${data.weather}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="match-replay">
      <Link className="match-replay__back" to={backTo}>{t("pages.replay.back")}</Link>
      <h2 className="match-replay__title">
        {t("pages.match.title")}{data ? ` — ${data.mapName}` : ""}
      </h2>
      {/* Rendered even while empty: the values arrive with the replay payload,
          and an element that appears late pushes the tabs down. */}
      <p className="match-replay__meta">{matchMeta}</p>
      <Tabs activeKey={tab} onChange={setTab} items={tabItems} className="match-replay__tabs" />
    </div>
  );
};

export default translate(MatchReplayPage);
