import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Checkbox } from "antd";
import { getLanguage } from "react-switch-lang";
import MapStage from "./MapStage";
import { drawHeat } from "./heatLayer";
import { getAggregateHeatmap } from "../../api/player";
import { matchFailureKind } from "../../helpers/matchError";
import { pluralUa } from "../../helpers/pluralUa";
import { scaleOf, worldToScreen } from "../../helpers/replayCamera";
import EmptyState from "../EmptyState";
import RetryAlert from "../RetryAlert";

const CANVAS_SIZE = 1000;
const LAYER_KEYS = ["drop", "kill", "death"];

// A server that does not count failures yet answers them with an empty map.
const isUnread = ({ failed, matchesCount }) => (failed ?? (matchesCount ? 0 : 1)) > 0;

// One match per request: the server reads a whole match for each, and the
// picture grows as they come. An answer holds everything known about the player
// on that map, so the one that counts the most matches is the one to show.
const useHeatmap = ({ rawMapName, matchIds, shard, accountId, playerName }) => {
  const [answers, setAnswers] = useState({});
  // One request at a time, across maps too: the server works through them one by
  // one and refuses whoever fills its line.
  const [asking, setAsking] = useState(false);
  // The map where a request itself failed: its other matches wait for Retry.
  const [stoppedOn, setStoppedOn] = useState(null);
  const [untilTomorrow, setUntilTomorrow] = useState(false);

  const waiting = matchIds.filter((id) => !answers[id]);
  const next = stoppedOn === rawMapName ? undefined : waiting[0];

  useEffect(() => {
    if (!next || asking) return;
    setAsking(true);
    // Kept even when the visitor has moved on to another map: it belongs to the
    // match, not to what is on screen.
    const settle = (data) => {
      setAsking(false);
      if (data?.layers) setAnswers((all) => ({ ...all, [next]: data }));
      else setStoppedOn(rawMapName);
    };
    getAggregateHeatmap({ shard, accountId, playerName, map: rawMapName, matchIds: [next] }).then(
      (response) => settle(response?.data),
      (error) => {
        setUntilTomorrow(matchFailureKind(error) === "daily_limit");
        settle(null);
      }
    );
  }, [asking, next, rawMapName, shard, accountId, playerName]);

  const retry = () => {
    setStoppedOn(null);
    setAnswers((all) => Object.fromEntries(Object.entries(all).filter(([, data]) => !isUnread(data))));
  };

  const answered = matchIds.map((id) => answers[id]).filter(Boolean);
  return {
    fullest: answered.reduce((best, data) => (best && best.matchesCount > data.matchesCount ? best : data), null),
    reading: next ? answered.length + 1 : 0,
    failed: next ? 0 : waiting.length + answered.filter(isUnread).length,
    untilTomorrow,
    retry,
  };
};

const AggregateHeatmap = ({ rawMapName, matches = [], shard, accountId, playerName, t }) => {
  const [active, setActive] = useState({ drop: true, kill: true, death: false });
  const matchIds = useMemo(
    () => matches.filter((m) => m && m.rawMapName === rawMapName).map((m) => m.id),
    [matches, rawMapName]
  );
  const total = matchIds.length;
  const { fullest, reading, failed, untilTomorrow, retry } = useHeatmap({ rawMapName, matchIds, shard, accountId, playerName });

  const heat = useMemo(() => {
    if (!fullest) return null;
    const canvas = document.createElement("canvas");
    canvas.width = CANVAS_SIZE;
    canvas.height = CANVAS_SIZE;
    const points = LAYER_KEYS.filter((k) => active[k]).flatMap((k) => fullest.layers[k] || []);
    drawHeat(canvas.getContext("2d"), points, { size: CANVAS_SIZE, mapMax: fullest.mapMax, radius: 16 });
    return { canvas, mapMax: fullest.mapMax };
  }, [fullest, active]);

  const paint = useCallback((ctx, { cam, vw, vh }) => {
    if (!heat) return;
    const corner = worldToScreen(cam, vw, vh, 0, 0);
    const side = heat.mapMax * scaleOf(cam, vw, vh);
    ctx.drawImage(heat.canvas, corner.x, corner.y, side, side);
  }, [heat]);

  const sample = (count) => {
    const forms = t("pages.maps.matchWords").split("|");
    const word = getLanguage() === "ua" ? pluralUa(count, forms) : forms[count === 1 ? 0 : 1];
    return t("pages.maps.sampleCount", { count, matches: word });
  };

  const count = fullest?.matchesCount || 0;
  const hasMap = reading > 0 || count > 0;

  return (
    <div className="aggregate-heatmap">
      <div className="aggregate-heatmap__controls">
        {LAYER_KEYS.map((k) => (
          <Checkbox key={k} checked={active[k]} onChange={(e) => setActive((a) => ({ ...a, [k]: e.target.checked }))}>
            {t(`pages.maps.layer${k.charAt(0).toUpperCase() + k.slice(1)}`)}
          </Checkbox>
        ))}
        {hasMap ? (
          <span className="aggregate-heatmap__count" role="status">
            {reading ? t("pages.maps.reading", { n: reading, total }) : sample(count)}
          </span>
        ) : null}
      </div>

      {failed ? (
        <RetryAlert
          type="warning"
          message={untilTomorrow
            ? t("pages.match.failure.daily_limit")
            : hasMap ? t("pages.maps.someFailed", { failed, total }) : t("pages.maps.failed")}
          onRetry={untilTomorrow ? undefined : retry}
          t={t}
        />
      ) : null}
      {hasMap ? (
        <>
          <MapStage rawMapName={rawMapName} paint={paint} />
          <p className="aggregate-heatmap__hint">{t("pages.maps.hint")}</p>
        </>
      ) : null}
      {!hasMap && !failed ? (
        <EmptyState className="aggregate-heatmap__empty">{t("pages.maps.aggregateEmpty")}</EmptyState>
      ) : null}
    </div>
  );
};

export default AggregateHeatmap;
