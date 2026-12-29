import React, { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { getLanguage } from "react-switch-lang";
import { getPlayerData } from "../api/player";
import { LANGUAGES } from "../Language/chooseLanguage";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import { classifyPlayerError } from "../helpers/playerError";
import { isAccountIdentifier, resolvePreferredPlayerName } from "../helpers/playerIdentity";
import { statDisplay, statNumber } from "../helpers/playerStats";

const REFRESH_DEFAULT_SEC = 60;
const REFRESH_MIN_SEC = 30;
const REFRESH_MAX_SEC = Math.floor(2147483647 / 1000);

// Read here and not through t(): OBS has no saved language, so the address may
// name one that the rest of the app has not loaded.
const DICTIONARIES = { en, ua };
const LOCALES = { en: "en-US", ua: "uk-UA" };

const placementTier = (placement) => {
  const p = Number(placement);
  if (!Number.isFinite(p) || p <= 0) return "na";
  if (p === 1) return "win";
  if (p <= 10) return "top10";
  if (p <= 25) return "top25";
  return "rest";
};

// `answer` is a reply without a player in it, or the error the request ended with.
const isMissing = (answer) => {
  if (answer?.code) return answer.code === "not_found";
  return answer?.status === 422 || classifyPlayerError(answer?.message).code === "not_found";
};

// A part PUBG did not answer for stays as the card already had it. Without the
// player's own record the answer has an account id in place of the name.
const fillGaps = (shown, answer) => {
  if (!shown) return answer;
  const platformInfo = isAccountIdentifier(answer.platformInfo.platformUserHandle) ? shown.platformInfo : answer.platformInfo;
  if (!answer.unanswered?.length) return { ...answer, platformInfo };
  const lacks = (part) => answer.unanswered.includes(part);
  return {
    ...answer,
    platformInfo,
    season: lacks("ranked") ? shown.season : answer.season,
    matches: lacks("matches") ? shown.matches : answer.matches,
    unanswered: answer.unanswered.filter((part) => shown.unanswered?.includes(part)),
  };
};

const Overlay = () => {
  const { platform, gameId } = useParams();
  const [searchParams] = useSearchParams();

  const requestedRefresh = Number(searchParams.get("refresh"));
  const refreshSec = Math.max(
    REFRESH_MIN_SEC,
    Number.isFinite(requestedRefresh) && requestedRefresh <= REFRESH_MAX_SEC
      ? requestedRefresh || REFRESH_DEFAULT_SEC
      : REFRESH_DEFAULT_SEC
  );
  const bgMode = searchParams.get("bg") || "dark";
  const accent = searchParams.get("accent") || null;
  const requestedLanguage = searchParams.get("lang");
  const language = LANGUAGES.includes(requestedLanguage) ? requestedLanguage : getLanguage();
  const words = DICTIONARIES[language].pages.overlay;

  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  // Goes on in a tab the browser calls hidden: OBS may report a source that way
  // while it is on the stream.
  useEffect(() => {
    let active = true;
    setData(null);
    setError(null);

    const load = async () => {
      const answer = await getPlayerData(platform, gameId, null, { notify: false, source: "overlay" })
        .catch((failure) => failure);
      if (!active) return;
      const payload = answer?.data?.data || answer?.data || null;
      if (!payload?.platformInfo) {
        setError(isMissing(answer) ? "errorNoPlayer" : "errorGeneric");
        return;
      }
      setData((shown) => fillGaps(shown, payload));
      setError(null);
    };

    load();
    const id = setInterval(load, refreshSec * 1000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [platform, gameId, refreshSec]);

  const writeNumber = (value, format) => value.toLocaleString(LOCALES[language], format);
  const stats = data?.segments?.[0]?.stats || {};
  const getStat = (key, { fallback = "0", unit = "", ...format } = {}) => {
    const value = statNumber(stats, key);
    return value === null ? statDisplay(stats, key, fallback) : `${writeNumber(value, format)}${unit}`;
  };
  const season = data?.season || null;
  const rankedInfo = season?.rankedInfo || null;
  const isRankKnown = Boolean(rankedInfo) || !data?.unanswered?.includes("ranked");
  const platformInfo = data?.platformInfo || {};
  const nickname = resolvePreferredPlayerName(platformInfo.platformUserHandle, gameId) || gameId;
  const rankBadge = rankedInfo?.iconUrl || rankedInfo?.iconFallbackUrl || "/images/ranks/opgg/unranked.webp";
  const rankLabel = rankedInfo?.label && rankedInfo.label !== "Unranked"
    ? rankedInfo.label
    : DICTIONARIES[language].pages.player.rank.unranked;
  const rp = rankedInfo?.currentRankPoint == null || rankedInfo.currentRankPoint === ""
    ? NaN : Number(rankedInfo.currentRankPoint);
  const matchItems = Array.isArray(data?.matches?.items) ? data.matches.items : [];
  const recentPlacements = matchItems
    .slice(0, 8)
    .map((match) => ({ id: match.id, tier: placementTier(match.placement), placement: match.placement }));

  const cardStyle = accent ? { "--overlay-accent": `#${accent.replace(/^#/, "")}` } : undefined;

  return (
    <div className={`overlay-page overlay-page--${bgMode}`}>
      <div className={`overlay-card overlay-card--${bgMode}`} style={cardStyle}>
        {error && !data ? (
          <div className="overlay-card__error">{words[error]}</div>
        ) : !data ? (
          <div className="overlay-card__loading">{words.loading}</div>
        ) : (
          <>
            <div className="overlay-card__head">
              {isRankKnown ? (
                <img
                  src={rankBadge}
                  alt={rankLabel}
                  className="overlay-card__rank"
                  onError={(e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src = "/images/ranks/opgg/unranked.webp";
                  }}
                />
              ) : <div className="overlay-card__rank" />}
              <div className="overlay-card__identity">
                <strong>{isAccountIdentifier(nickname) ? DICTIONARIES[language].pages.favorites.nameless : nickname}</strong>
                {isRankKnown ? <span>{rankLabel}{Number.isFinite(rp) ? ` - ${writeNumber(rp)} RP` : ""}</span> : null}
              </div>
              <div className="overlay-card__brand">PUBG TRACKER</div>
            </div>

            <div className="overlay-card__stats">
              <div className="overlay-stat">
                <span>{words.statKd}</span>
                <strong>{getStat("kd", { minimumFractionDigits: 2 })}</strong>
              </div>
              <div className="overlay-stat">
                <span>{words.statWin}</span>
                <strong>{getStat("wlPercentage", { fallback: "0%", unit: "%" })}</strong>
              </div>
              <div className="overlay-stat">
                <span>{words.statAvgDmg}</span>
                <strong>{getStat("avgDamage")}</strong>
              </div>
              <div className="overlay-stat">
                <span>{words.statMatches}</span>
                <strong>{getStat("matchesPlayed")}</strong>
              </div>
            </div>
            <p className="overlay-card__scope">{words.scope}</p>

            {recentPlacements.length ? (
              <div className="overlay-card__recent">
                <span>{words.lastMatches}</span>
                <div className="overlay-card__dots">
                  {recentPlacements.map((item) => (
                    <i
                      key={item.id}
                      className={`overlay-dot overlay-dot--${item.tier}`}
                      title={`#${item.placement}`}
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
};

export default Overlay;
