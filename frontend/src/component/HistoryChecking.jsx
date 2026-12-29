import React, { useState, useEffect, useCallback } from "react";
import { m } from "framer-motion";
import { Link } from "react-router-dom";
import { translate } from "react-switch-lang";
import { getRecentSearches } from "../api/player";
import {
  cacheRecentSearches,
  getHistory,
  HISTORY_UPDATED_EVENT,
  MAX_RECENT_ITEMS,
  readCachedRecentSearches,
  readHistory,
} from "../cookie/store";
import { getIconComponentPlatfrom, getPlatformAvatar } from "../helpers/other";
import { normalizeDisplayName, stripPlatformPrefix } from "../helpers/playerIdentity";
import { smallRankIcon } from "../helpers/rankIcons";

const EMPTY_LIST = [];
const UNRANKED_ICON = "/images/ranks/opgg/unranked.webp";

const normalizeHistoryEntries = (historyMap = {}) => {
  return Object.entries(historyMap || {})
    .flatMap(([entryKey, player]) => {
      const rawKey = String(entryKey || "");
      const delimiterIndex = rawKey.indexOf(":");
      const platformFromKey = delimiterIndex >= 0 ? rawKey.slice(0, delimiterIndex) : "";
      const gameIdFromKey = delimiterIndex >= 0 ? rawKey.slice(delimiterIndex + 1) : rawKey;
      const platform = player?.platform || platformFromKey || "steam";
      const gameId = stripPlatformPrefix(player?.gameId || gameIdFromKey || entryKey, platform);
      const nickname = normalizeDisplayName(player?.nickname, gameId, platform);
      const avatar = player?.avatar || getPlatformAvatar(platform);

      if (!gameId) return [];

      return [{
        id: `${platform}:${gameId}`,
        platform,
        gameId,
        nickname,
        avatar,
        rankIconUrl: player?.rankIconUrl || null,
        rankLabel: player?.rankLabel || null,
        rating: player?.rating ?? null,
        searchedAt: Number(player?.searchedAt || 0),
      }];
    })
    .sort((a, b) => (b?.searchedAt || 0) - (a?.searchedAt || 0));
};

const normalizeRecentEntries = (items = []) => {
  if (!Array.isArray(items)) return EMPTY_LIST;

  return items
    .flatMap((item) => {
      const platform = item?.platform || "steam";
      const gameId = stripPlatformPrefix(item?.gameId || "", platform);
      const nickname = normalizeDisplayName(item?.nickname, gameId, platform);
      const avatar = item?.avatar || getPlatformAvatar(platform);
      if (!gameId) return [];

      return [{
        id: item?.id || `${platform}:${gameId}`,
        platform,
        gameId,
        nickname,
        avatar,
        rankIconUrl: item?.rankIconUrl || null,
        rankLabel: item?.rankLabel || null,
        rating: item?.rating ?? null,
        searchedAt: Number(item?.searchedAt || 0),
      }];
    })
    .sort((a, b) => (b?.searchedAt || 0) - (a?.searchedAt || 0));
};

// One row per item the list will hold, not a token three. These rows exist to
// hold the height open until the request lands, and a placeholder shorter than
// what replaces it just makes the shift smaller.
const SKELETON_ROWS = Array.from({ length: MAX_RECENT_ITEMS }, (_, row) => row);

const HistorySkeleton = () =>
  SKELETON_ROWS.map((row) => (
    <div className="historycheck_block historycheck_block--loading" key={row}>
      <div className="historycheck_block-left">
        <span className="skeleton skeleton--avatar" aria-hidden="true" />
        <span className="skeleton skeleton--label" aria-hidden="true" />
      </div>
      <span className="skeleton skeleton--badge" aria-hidden="true" />
    </div>
  ));

const rankName = (label, t) => (label && label !== "Unranked" ? label : t("pages.player.rank.unranked"));

const HistoryBlocks = ({ items, t, loading = false }) => {
  if (!items.length) {
    if (loading) {
      return <HistorySkeleton />;
    }

    return (
      <div className="historycheck_block historycheck_block--empty">
        <div className="historycheck_block-left">
          <div className="nickname">
            {t("other.words.notAvailable")}
          </div>
        </div>
      </div>
    );
  }

  return items.map((player) => (
    <Link
      to={`/player/${player.platform}/${encodeURIComponent(player.gameId)}`}
      className="historycheck_block"
      key={player.id}
    >
      <div className="historycheck_block-left">
        <img
          alt={player.nickname}
          src={player.avatar || "/images/steam_avatar.jpg"}
          onError={(e) => {
            e.currentTarget.onerror = null;
            e.currentTarget.src = "/images/steam_avatar.jpg";
          }}
        />
        <div className="nickname">
          {player.nickname}
          <span>{t("other.words.viewStats")}</span>
        </div>
      </div>
      <div className="historycheck_block-platform">
        {getIconComponentPlatfrom(player.platform)}
      </div>
      <div className="historycheck_block-mmr">
        <img
          src={smallRankIcon(player.rankIconUrl || UNRANKED_ICON)}
          alt={rankName(player.rankLabel, t)}
          title={rankName(player.rankLabel, t)}
          onError={(e) => {
            e.currentTarget.onerror = null;
            e.currentTarget.src = UNRANKED_ICON;
          }}
        />
      </div>
    </Link>
  ));
};

const HistoryChecking = ({ t }) => {
  const [historyList, setHistoryList] = useState(() =>
    normalizeHistoryEntries(readHistory())
  );
  const [recentList, setRecentList] = useState(() =>
    normalizeRecentEntries(readCachedRecentSearches())
  );
  const [recentLoading, setRecentLoading] = useState(true);

  const loadHistory = useCallback(async () => {
    const items = await getHistory();
    setHistoryList(normalizeHistoryEntries(items || {}));
  }, []);

  const loadRecent = useCallback(async () => {
    try {
      const response = await getRecentSearches();
      const payload = response?.data?.data || response?.data;
      // A failure arrives as HTTP 200 with a message and no list.
      if (!Array.isArray(payload)) return;
      const items = normalizeRecentEntries(payload);
      setRecentList(items);
      await cacheRecentSearches(items);
    } catch (_e) {
      // Keep whatever the cache seeded — replacing it with an empty list would
      // swap real entries for the "N/A" placeholder.
    } finally {
      setRecentLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHistory();
    loadRecent();

    const onHistoryUpdated = () => {
      loadHistory();
    };

    const onStorageUpdated = (event) => {
      if (event.key === "history") {
        loadHistory();
      }
    };

    window.addEventListener(HISTORY_UPDATED_EVENT, onHistoryUpdated);
    window.addEventListener("storage", onStorageUpdated);

    return () => {
      window.removeEventListener(HISTORY_UPDATED_EVENT, onHistoryUpdated);
      window.removeEventListener("storage", onStorageUpdated);
    };
  }, [loadHistory, loadRecent]);

  // Only collapse once the request has actually settled. Returning nothing
  // while it is still in flight is what left .history-list 0px tall on a first
  // visit, so the two columns dropped in together and shoved the page down.
  if (!historyList.length && !recentList.length && !recentLoading) {
    return <></>;
  }

  return (
    <>
      <div>
        <m.div
          className="titlehistory"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.3 }}
        >
          {t("other.words.yourHistory")}
        </m.div>
        <m.div
          className="historycheck"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.3 }}
        >
          <HistoryBlocks items={historyList} t={t} />
        </m.div>
      </div>

      <div>
        <m.div
          className="titlehistory"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.35 }}
        >
          {t("other.words.recentSearched")}
        </m.div>
        <m.div
          className="historycheck"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.35 }}
        >
          <HistoryBlocks items={recentList} t={t} loading={recentLoading} />
        </m.div>
      </div>
    </>
  );
};

export default translate(HistoryChecking);
