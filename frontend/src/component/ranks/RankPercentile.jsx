// Where this player sits, measured against the tier census.
//
// The census stores one rank point per account per day and the endpoint ships
// the RP standing at each whole percentile, so placing a visitor is a lookup
// rather than a query of their own -- and the same cached response serves every
// player page.
//
// It renders nothing rather than something vague. No sample, a sample too thin
// to cut, a census about a different season, or a player with no ranked
// reading all end the same way: no line at all.

import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getLanguage } from "react-switch-lang";
import { getRankDistribution } from "../../api/census";
import { localisedPath } from "../../helpers/localisedPath";
import { rpPercentile } from "../../helpers/rankPercentile";
import { normalizePlatform } from "../../helpers/playerIdentity";

// Counted out of a hundred, and always upwards. "Top 6%" asks the reader to
// invert it before they can tell whether it is good, and most do not -- so the
// number rises with skill instead, and there is no level at which the sentence
// changes direction.
const OUT_OF = 100;

// Past this the badge is dropped. "Top 97%" is not a phrase anybody uses --
// the idiom only carries for small numbers -- and it would read worst for the
// players it reads worst for. This governs a decoration only: the sentence
// says the same thing at every level.
const BADGE_UP_TO = 50;

const groupDigits = (value) =>
  new Intl.NumberFormat(getLanguage() === "ua" ? "uk-UA" : "en-US").format(Number(value) || 0);

const RankPercentile = ({ t, rankPoint, seasonId, platform, load = getRankDistribution, days = 7 }) => {
  const [data, setData] = useState(null);

  useEffect(() => {
    let alive = true;
    Promise.resolve()
      .then(() => load(days))
      .then((response) => {
        if (alive) setData(response?.data ?? null);
      })
      .catch(() => {
        if (alive) setData(null);
      });
    return () => {
      alive = false;
    };
  }, [load, days]);

  if (!data) return null;

  // A standing has to be measured against the ladder it belongs to. After a
  // reset the census serves the previous season for days, and the page can be
  // showing any season at all.
  if (!seasonId || data.seasonId !== seasonId) return null;
  // And against the shard it was sampled on: Kakao shares the PC season id but
  // runs its own ladder, which the Steam-only census does not measure.
  if (!platform || normalizePlatform(platform) !== data.shard) return null;

  const at = rpPercentile(rankPoint, data.rpPercentiles);
  if (at === null) return null;

  const below = OUT_OF - at;

  // The visible line answers the one question the reader arrived with. How
  // the number was arrived at is real and has to be reachable -- but in the
  // same sentence it buried the answer, so it lives on the hover and on the
  // page the link already points at.
  const detail = t("pages.player.percentile.detail", {
    accounts: groupDigits(data.accounts),
    days: data.days ?? days,
  });

  return (
    <>
      <p className="player-rank-percentile">
        {/* The visible line answers the one question the reader arrived with, and
            /rank-points is the page that answers it at length. It used to point
            at /ranks#distribution, which answers the neighbouring question about
            tier shares. */}
        <Link to={localisedPath("/rank-points")} title={detail}>
          {t("pages.player.percentile.line", { n: below })}
          {/* The same measurement from the other end, for readers who already
              think in "top n%". Second, and quieter: it is the framing that
              needs inverting before it means anything. */}
          {at <= BADGE_UP_TO && (
            <span className="player-rank-percentile__top">
              {t("pages.player.percentile.top", { percent: at })}
            </span>
          )}
        </Link>
      </p>
      {/* A second, quieter footnote rather than a second sentence bolted onto
          the first: the standing above is the one question a reader arrived
          with, and this is the neighbouring one. The player page is
          noindex, so this is also how the ranked-lobbies page picks up
          equity from every profile that renders it. */}
      <p className="player-rank-percentile__lobby">
        <Link to={localisedPath("/ranked-lobbies")}>{t("pages.player.percentile.lobbyLink")}</Link>
      </p>
    </>
  );
};

// The room those two lines will need, held from the first paint: they come after
// the profile, and the tabs below used to jump. Written as the longest variant
// of the text, so the real one never takes more.
export const RankPercentileSpace = ({ t }) => (
  <div className="player-rank-standing__space" aria-hidden="true">
    <p className="player-rank-percentile">
      {t("pages.player.percentile.line", { n: 50 })}
      <span className="player-rank-percentile__top">{t("pages.player.percentile.top", { percent: 50 })}</span>
    </p>
    <p className="player-rank-percentile__lobby">{t("pages.player.percentile.lobbyLink")}</p>
  </div>
);

export default RankPercentile;
