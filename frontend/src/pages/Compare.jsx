import React, { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { Alert, Button } from "antd";
import {
  ArrowLeftOutlined,
  CloseOutlined,
  SwapOutlined,
} from "@ant-design/icons";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { translate } from "react-switch-lang";
import { getPlayerData, resolvePlayers } from "../api/player";
import { isAccountIdentifier, resolvePreferredPlayerName, normalizePlatform } from "../helpers/playerIdentity";
import { getPlatformAvatar } from "../helpers/other";
import { statNumber, statDisplay } from "../helpers/playerStats";
import { withKnownName } from "../helpers/knownName";
import { classifyPlayerError } from "../helpers/playerError";
import { buildCompareResolveBatches } from "../helpers/compareBatchResolve";
import { SkeletonFrame } from "../component/Skeleton";

// Named by the same words as on the profile: pages.player.stats.<key>.
const COMPARE_ROWS = [
  { key: "matchesPlayed", direction: "higher" },
  { key: "wins", direction: "higher" },
  { key: "kd", direction: "higher" },
  { key: "wlPercentage", direction: "higher" },
  { key: "top10Rate", direction: "higher" },
  { key: "avgDamage", direction: "higher" },
  { key: "killsPerMatch", direction: "higher" },
  { key: "headshotRate", direction: "higher" },
  { key: "kills", direction: "higher" },
  { key: "longestKill", direction: "higher" },
  { key: "top10s", direction: "higher" },
  { key: "timePlayed", direction: "higher" },
];

const parseSlot = (raw) => {
  if (typeof raw !== "string" || !raw.includes(":")) return null;
  const [platformPart, ...rest] = raw.split(":");
  const id = rest.join(":").trim();
  if (!id) return null;
  return { platform: normalizePlatform(platformPart), id };
};

const buildSlotParam = (slot) => `${slot.platform}:${slot.id}`;

const getStatValue = (stats, key) => statNumber(stats, key);

const getStatDisplay = (stats, key) => statDisplay(stats, key, "-");

function profilesReducer(state, action) {
  switch (action.type) {
    case "start":
      return { ...state, [action.slotKey]: { loading: true, error: null, data: null } };
    case "success":
      return { ...state, [action.slotKey]: { loading: false, error: null, data: action.data } };
    case "failed":
      return { ...state, [action.slotKey]: { loading: false, error: action.error, data: null } };
    default:
      return state;
  }
}

const Compare = ({ t }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const slots = useMemo(() => {
    const collected = [];
    ["p1", "p2", "p3"].forEach((key) => {
      const slot = parseSlot(searchParams.get(key));
      if (slot) collected.push(slot);
    });
    return collected;
  }, [searchParams]);

  const [profiles, profilesDispatch] = useReducer(profilesReducer, {});
  const profilesRef = useRef(profiles);

  useEffect(() => {
    profilesRef.current = profiles;
  }, [profiles]);

  // An answer is stored under the player it was asked for, so a late one needs
  // no guard: it can only fill its own column.
  const loadSlot = useCallback(async (slot) => {
    const slotKey = buildSlotParam(slot);
    profilesDispatch({ type: "start", slotKey });
    try {
      // The column says what went wrong, a toast on top would say it twice.
      const response = await getPlayerData(slot.platform, slot.id, null, { notify: false });
      const payload = withKnownName(response?.data?.data || response?.data || null, slot.platform);
      if (payload?.platformInfo) {
        profilesDispatch({ type: "success", slotKey, data: payload });
      } else {
        profilesDispatch({ type: "failed", slotKey, error: classifyPlayerError(response) });
      }
    } catch (err) {
      profilesDispatch({ type: "failed", slotKey, error: classifyPlayerError(err) });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      // Swapping or removing a column rebuilds `slots` from the query string but
      // introduces no new players, so only ask for the ones not here or on their way.
      const pending = slots.filter((slot) => {
        const held = profilesRef.current[buildSlotParam(slot)];
        return !held?.data && !held?.loading;
      });
      if (!pending.length) return;

      const batches = buildCompareResolveBatches(pending);
      if (batches.length) {
        try {
          await Promise.all(batches.map((batch) => resolvePlayers(batch.platform, batch.gameIds)));
        } catch (_err) {
          // best-effort cache warm-up; per-slot fetches below remain the source of truth
        }
      }
      if (!cancelled) pending.forEach(loadSlot);
    };

    if (slots.length) load();

    return () => {
      cancelled = true;
    };
  }, [slots, loadSlot]);

  const updateSlots = useCallback(
    (nextSlots) => {
      const params = new URLSearchParams();
      nextSlots.slice(0, 3).forEach((slot, index) => {
        params.set(`p${index + 1}`, buildSlotParam(slot));
      });
      setSearchParams(params, { replace: true });
    },
    [setSearchParams]
  );

  const handleRemoveSlot = (index) => {
    const next = slots.filter((_, i) => i !== index);
    updateSlots(next);
  };

  const handleSwapSlots = () => {
    if (slots.length < 2) return;
    const next = [...slots];
    [next[0], next[1]] = [next[1], next[0]];
    updateSlots(next);
  };

  // idx is the router's own count of pages visited here. A shared link opens at
  // zero, with nothing to go back to.
  const goBack = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate("/"));

  const winners = useMemo(() => {
    if (slots.length < 2) return {};
    const result = {};
    COMPARE_ROWS.forEach((row) => {
      const comparable = [];

      slots.forEach((slot, index) => {
        const slotKey = buildSlotParam(slot);
        const data = profiles[slotKey]?.data;
        const stats = data?.segments?.[0]?.stats;
        const value = getStatValue(stats, row.key);
        if (value !== null) comparable.push({ index, value });
      });

      // A winner needs something to win against, and a tie has no winner.
      if (comparable.length < 2) {
        result[row.key] = -1;
        return;
      }

      const best = comparable.reduce((acc, current) =>
        row.direction === "lower"
          ? current.value < acc.value
            ? current
            : acc
          : current.value > acc.value
            ? current
            : acc
      );
      const isTied = comparable.filter((entry) => entry.value === best.value).length > 1;

      result[row.key] = isTied ? -1 : best.index;
    });
    return result;
  }, [slots, profiles]);

  if (!slots.length) {
    return (
      <div className="content compare-page compare-page--empty">
        <div className="compare-empty">
          <h1>{t("pages.compare.title")}</h1>
          <p>{t("pages.compare.empty")}</p>
          <Button className="brand-btn" type="primary" onClick={() => navigate("/favorites")}>
            {t("pages.compare.goFavorites")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="content compare-page">
      <h1 className="sr-only">{t("pages.compare.title")}</h1>
      <div className="compare-page__toolbar">
        <Button type="link" icon={<ArrowLeftOutlined />} size="small" onClick={goBack}>
          {t("pages.compare.back")}
        </Button>
        {slots.length >= 2 ? (
          <Button type="link" icon={<SwapOutlined />} size="small" onClick={handleSwapSlots}>
            {t("pages.compare.swap")}
          </Button>
        ) : null}
      </div>

      <div className={`compare-grid compare-grid--cols-${slots.length}`}>
        {slots.map((slot, index) => {
          const slotKey = buildSlotParam(slot);
          const entry = profiles[slotKey] || { loading: true, error: null, data: null };
          const data = entry.data;
          const platformInfo = data?.platformInfo || {};
          const rankedInfo = data?.season?.rankedInfo || null;
          const displayName =
            resolvePreferredPlayerName(platformInfo.platformUserHandle, slot.id) || slot.id;
          const profileId = isAccountIdentifier(slot.id) ? displayName : slot.id;
          const avatar = platformInfo.avatarUrl || getPlatformAvatar(slot.platform);
          const rankBadge = rankedInfo?.iconUrl || rankedInfo?.iconFallbackUrl || "/images/ranks/opgg/unranked.webp";
          const isRanked = rankedInfo?.label && rankedInfo.label !== "Unranked";
          const rankUnknown = !rankedInfo && data?.unanswered?.includes("ranked");

          return (
            <div className="compare-column" key={slotKey}>
              <div className="compare-column__head">
                <button
                  type="button"
                  className="compare-column__remove"
                  aria-label={t("pages.compare.remove")}
                  onClick={() => handleRemoveSlot(index)}
                >
                  <CloseOutlined />
                </button>

                {entry.loading ? (
                  // Wears the profile row's own class: the avatar, the name
                  // block and the rank badge are already the right size, so
                  // nothing shifts when the player resolves.
                  <SkeletonFrame className="compare-column__profile" label={t("pages.compare.loading")}>
                    <span className="skeleton skeleton--avatar" aria-hidden="true" />
                    <div>
                      <span className="skeleton skeleton--heading" aria-hidden="true" />
                      <span className="skeleton skeleton--label" aria-hidden="true" />
                    </div>
                    <span className="skeleton skeleton--badge" aria-hidden="true" />
                  </SkeletonFrame>
                ) : entry.error ? (
                  <div className="compare-column__error">
                    <Alert
                      type="error"
                      message={t(`pages.playerError.${entry.error.code}.title`)}
                      description={t(`pages.playerError.${entry.error.code}.description`)}
                      showIcon
                    />
                    <Button size="small" onClick={() => loadSlot(slot)}>
                      {t("pages.playerError.retry")}
                    </Button>
                  </div>
                ) : (
                  <Link to={`/player/${slot.platform}/${encodeURIComponent(profileId)}`} className="compare-column__profile">
                    <img
                      src={avatar}
                      alt={displayName}
                      onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = "/images/steam_avatar.jpg";
                      }}
                    />
                    <div>
                      <strong>{isAccountIdentifier(displayName) ? t("pages.favorites.nameless") : displayName}</strong>
                      <span>{slot.platform.toUpperCase()}</span>
                    </div>
                    {rankUnknown ? null : (
                      <img
                        src={rankBadge}
                        alt={isRanked ? rankedInfo.label : t("pages.player.rank.unranked")}
                        className="compare-column__rank"
                        onError={(e) => {
                          e.currentTarget.onerror = null;
                          e.currentTarget.src = "/images/ranks/opgg/unranked.webp";
                        }}
                      />
                    )}
                  </Link>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <p className="compare-page__scope">{t("pages.compare.scope")}</p>

      <div className="compare-table">
        {COMPARE_ROWS.map((row) => (
          <div className="compare-row" key={row.key}>
            <div className="compare-row__label">{t(`pages.player.stats.${row.key}`)}</div>
            <div className={`compare-row__values compare-row__values--cols-${slots.length}`}>
              {slots.map((slot, index) => {
                const slotKey = buildSlotParam(slot);
                const data = profiles[slotKey]?.data;
                const stats = data?.segments?.[0]?.stats;
                const display = getStatDisplay(stats, row.key);
                const value = getStatValue(stats, row.key);
                const isWinner = slots.length >= 2 && winners[row.key] === index && value !== null;
                return (
                  <span
                    key={slotKey}
                    className={`compare-cell ${isWinner ? "compare-cell--winner" : ""} ${
                      value === null ? "compare-cell--missing" : ""
                    }`}
                  >
                    {display}
                  </span>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default translate(Compare);
