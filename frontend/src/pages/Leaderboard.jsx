import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Table, Select, Radio, Input, Alert, Button, Tooltip } from "antd";
import { ReloadOutlined, SwapOutlined } from "@ant-design/icons";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { translate } from "react-switch-lang";
import { getLeaderboard, getSeasons } from "../api/leaderboard";
import { shardForRegion } from "../helpers/leaderboardShard";
import { getCurrentLocale } from "../helpers/locale";
import { classifyPlayerError } from "../helpers/playerError";
import { RANK_LADDER } from "../helpers/rankLadder";
import { smallRankIcon } from "../helpers/rankIcons";
import { LeaderboardHeading, LeaderboardIntro } from "../component/leaderboard/LeaderboardIntro";
import LeaderboardSkeleton from "../component/skeletons/LeaderboardSkeleton";
import { PAGE_SIZE } from "../component/leaderboard/leaderboardLayout";

const REGIONS = [
  { value: "pc-na", label: "PC · NA" },
  { value: "pc-eu", label: "PC · EU" },
  { value: "pc-as", label: "PC · AS" },
  { value: "pc-sea", label: "PC · SEA" },
  { value: "pc-sa", label: "PC · SA" },
  { value: "pc-kakao", label: "PC · KAKAO" },
];
const GAME_MODES = ["solo", "solo-fpp", "duo", "duo-fpp", "squad", "squad-fpp"];
const DEFAULT_PLATFORM = "pc-eu";
const DEFAULT_MODE = "squad-fpp";
const MAX_COMPARE = 3;
// PUBG has regional boards from Season 7 on; an older season can only fail.
const FIRST_REGIONAL_SEASON = 7;
// PUBG sends a division for every tier, also for the two that have none.
const SINGLE_RANK_TIERS = new Set(RANK_LADDER.filter(({ divisions }) => divisions === 1).map(({ key }) => key));
// Re-exported, not defined here: the reserved box and the Suspense fallback
// need the same number and cannot import this file, which carries antd's Table.
// Leaderboard.test.jsx pins the table's page size and the skeleton's row count
// to it from this side.
export { PAGE_SIZE };

const pct = (ratio) => (ratio == null ? "—" : `${(Number(ratio) * 100).toFixed(1)}%`);
const round = (n) => Math.round(Number(n || 0));
const dec1 = (n) => (n == null ? "—" : Number(n).toFixed(1));

const NO_ENTRIES = [];

const fetchedLabel = (ms) => {
  const date = new Date(ms);
  const clock = { hour: "2-digit", minute: "2-digit" };
  const isToday = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(getCurrentLocale(), isToday ? clock : { day: "numeric", month: "short", ...clock });
};

const Leaderboard = ({ t }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const platform = searchParams.get("platform") || DEFAULT_PLATFORM;
  const gameMode = searchParams.get("mode") || DEFAULT_MODE;
  const seasonParam = searchParams.get("season") || null;

  const [seasons, setSeasons] = useState([]);
  const [currentSeasonId, setCurrentSeasonId] = useState(null);
  const season = seasonParam || currentSeasonId;
  // Kept with the selection it answers for: no rows under another region's
  // selectors, and a refresh leaves them in place. Without an answer the skeleton
  // stands in from the first render on, or everything below the table jumps.
  const boardKey = [platform, gameMode, seasonParam || ""].join("|");
  const [board, setBoard] = useState(null);
  const [failure, setFailure] = useState(null);
  const shown = board?.key === boardKey ? board : null;
  const failed = failure?.key === boardKey;
  const entries = shown ? shown.entries : NO_ENTRIES;
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState("");
  const [nameFilter, setNameFilter] = useState("");
  const [selected, setSelected] = useState([]);
  const [reloadToken, setReloadToken] = useState(0);
  const shard = shardForRegion(platform);

  // Debounce the search box (6).
  useEffect(() => {
    const id = setTimeout(() => setNameFilter(searchInput), 250);
    return () => clearTimeout(id);
  }, [searchInput]);

  const patchParams = useCallback(
    (patch) => {
      const next = new URLSearchParams(searchParams);
      Object.entries(patch).forEach(([key, value]) => {
        if (value) next.set(key, value);
        else next.delete(key);
      });
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  // The season list, for the selector.
  useEffect(() => {
    let cancelled = false;
    getSeasons(platform)
      .then((res) => {
        if (cancelled) return;
        const catalog = res?.data || {};
        setSeasons(catalog.seasons || []);
        setCurrentSeasonId(catalog.currentSeasonId || null);
      })
      .catch(() => {
        if (!cancelled) setSeasons([]);
      });
    return () => {
      cancelled = true;
    };
  }, [platform]);

  // No season in the address means the current one, and the server knows which
  // that is. Waiting for the season list here would ask for the same board twice.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailure(null);
    getLeaderboard(platform, gameMode, seasonParam)
      .then((res) => {
        if (cancelled) return;
        // PUBG has no such board: that is an empty one, not a failure.
        const rows = res?.data?.entries || (res?.code === "not_found" ? NO_ENTRIES : null);
        if (rows) {
          setBoard({ key: boardKey, entries: rows, fetchedAt: res.data?.fetchedAt, stale: res.data?.stale });
          // A picked player who has left the board has no row to untick.
          setSelected((picked) => picked.filter((key) => rows.some((row) => rowKeyOf(row) === key)));
        } else {
          setFailure({ key: boardKey });
        }
      })
      .catch((error) => {
        if (!cancelled) setFailure({ key: boardKey, untilTomorrow: classifyPlayerError(error).code === "daily_limit" });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [platform, gameMode, seasonParam, boardKey, reloadToken]);

  // Clear selection when the dataset changes.
  useEffect(() => {
    setSelected([]);
  }, [platform, gameMode, seasonParam]);

  const filtered = useMemo(() => {
    const q = nameFilter.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((row) => (row.name || "").toLowerCase().includes(q));
  }, [entries, nameFilter]);

  const columns = useMemo(
    () => [
      { title: t("pages.leaderboards.rank"), dataIndex: "rank", key: "rank", width: 64, sorter: (a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity), defaultSortOrder: "ascend" },
      {
        title: t("pages.leaderboards.player"),
        dataIndex: "name",
        key: "name",
        render: (name) => <Link to={`/player/${shard}/${encodeURIComponent(name)}`}>{name}</Link>,
      },
      {
        title: t("pages.leaderboards.tier"),
        dataIndex: "tier",
        key: "tier",
        responsive: ["md"],
        render: (tier, row) => {
          if (!tier) return <span className="leaderboard-page__tier-empty">—</span>;
          const label = row.subTier && !SINGLE_RANK_TIERS.has(tier.toLowerCase()) ? `${tier} ${row.subTier}` : tier;
          return (
            <span className="leaderboard-page__tier">
              <img
                className="leaderboard-page__tier-icon"
                src={smallRankIcon(row.tierIconUrl || row.tierIconFallbackUrl || "/images/ranks/opgg/unranked.webp")}
                alt=""
                loading="lazy"
                onError={(e) => {
                  if (row.tierIconFallbackUrl && e.currentTarget.src.indexOf(row.tierIconFallbackUrl) === -1) {
                    e.currentTarget.src = row.tierIconFallbackUrl;
                  } else {
                    e.currentTarget.src = "/images/ranks/opgg/unranked.webp";
                  }
                }}
              />
              <span>{label}</span>
            </span>
          );
        },
      },
      { title: t("pages.leaderboards.rp"), dataIndex: "rankPoints", key: "rankPoints", render: round, sorter: (a, b) => a.rankPoints - b.rankPoints },
      { title: t("pages.leaderboards.games"), dataIndex: "games", key: "games", responsive: ["sm"], render: round, sorter: (a, b) => a.games - b.games },
      { title: t("pages.leaderboards.wins"), dataIndex: "wins", key: "wins", responsive: ["lg"], render: round, sorter: (a, b) => a.wins - b.wins },
      { title: t("pages.leaderboards.winRate"), dataIndex: "winRatio", key: "winRatio", responsive: ["sm"], render: pct, sorter: (a, b) => a.winRatio - b.winRatio },
      { title: t("pages.leaderboards.avgRank"), dataIndex: "avgRank", key: "avgRank", responsive: ["lg"], render: (v) => (v ? `#${dec1(v)}` : "—"), sorter: (a, b) => a.avgRank - b.avgRank },
      { title: t("pages.leaderboards.avgKills"), dataIndex: "avgKills", key: "avgKills", responsive: ["lg"], render: dec1, sorter: (a, b) => a.avgKills - b.avgKills },
      { title: t("pages.leaderboards.avgDamage"), dataIndex: "avgDamage", key: "avgDamage", responsive: ["md"], render: round, sorter: (a, b) => a.avgDamage - b.avgDamage },
      { title: t("pages.leaderboards.kills"), dataIndex: "kills", key: "kills", render: round, sorter: (a, b) => a.kills - b.kills },
    ],
    [t, shard]
  );

  const selectionFull = selected.length >= MAX_COMPARE;

  const rowSelection = {
    selectedRowKeys: selected,
    // A search hides rows; without this antd forgets the ones already picked.
    preserveSelectedRowKeys: true,
    // No select-all: Compare takes at most MAX_COMPARE players.
    hideSelectAll: true,
    onChange: (keys) => {
      // Cap the selection at MAX_COMPARE (keep the most recently picked).
      setSelected(keys.slice(-MAX_COMPARE));
    },
    getCheckboxProps: (row) => ({
      "aria-label": t("pages.leaderboards.pick", { name: row.name }),
      disabled: !selected.includes(rowKeyOf(row)) && selectionFull,
    }),
    renderCell: (checked, row, index, node) => {
      const isDisabled = !checked && selectionFull;
      if (!isDisabled) return node;
      return (
        <Tooltip title={t("pages.leaderboards.compareLimit", { max: MAX_COMPARE })}>
          {/* wrap in a span so the tooltip still fires over the disabled checkbox */}
          <span className="leaderboard-page__cb-disabled">{node}</span>
        </Tooltip>
      );
    },
  };

  const handleCompare = () => {
    const byKey = new Map(entries.map((e) => [rowKeyOf(e), e]));
    const params = new URLSearchParams();
    selected
      .map((key) => byKey.get(key))
      .filter(Boolean)
      .slice(0, MAX_COMPARE)
      .forEach((row, i) => {
        params.set(`p${i + 1}`, `${shard}:${row.name}`);
      });
    navigate(`/compare?${params.toString()}`);
  };

  const seasonOptions = seasons
    .filter((s) => s.seasonNumber >= FIRST_REGIONAL_SEASON)
    .map((s) => ({ value: s.id, label: t("pages.leaderboards.seasonOption", { number: s.seasonNumber }) }));

  return (
    <div className="content leaderboard-page">
      {/* Shared with the static shell rather than written twice: the build
          renders this very component into leaderboards.html. */}
      <LeaderboardHeading />

      <div className="leaderboard-page__filters">
        <Select
          className="leaderboard-page__platform"
          popupClassName="leaderboard-page__dropdown"
          aria-label={t("pages.leaderboards.region")}
          value={platform}
          onChange={(value) => patchParams({ platform: value })}
          options={REGIONS}
        />
        <Radio.Group
          role="radiogroup"
          aria-label={t("pages.leaderboards.mode")}
          value={gameMode}
          onChange={(e) => patchParams({ mode: e.target.value })}
          optionType="button"
          buttonStyle="solid"
          options={GAME_MODES.map((m) => ({ value: m, label: m }))}
        />
        <Select
          className="leaderboard-page__season"
          popupClassName="leaderboard-page__dropdown"
          aria-label={t("pages.leaderboards.season")}
          placeholder={t("pages.leaderboards.season")}
          value={seasonOptions.some((s) => s.value === season) ? season : undefined}
          onChange={(value) => patchParams({ season: value })}
          options={seasonOptions}
        />
        <Input
          className="leaderboard-page__search"
          aria-label={t("pages.leaderboards.search")}
          placeholder={t("pages.leaderboards.search")}
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          allowClear
        />
        <Tooltip title={t("pages.leaderboards.refresh")}>
          <Button
            className="leaderboard-page__icon-btn"
            aria-label={t("pages.leaderboards.refresh")}
            icon={<ReloadOutlined spin={loading} />}
            onClick={() => setReloadToken((n) => n + 1)}
            disabled={loading}
          />
        </Tooltip>
      </div>

      <div className="leaderboard-page__meta">
        {entries.length ? (
          <span className="leaderboard-page__count">
            {t("pages.leaderboards.showing", { count: filtered.length, total: entries.length })}
          </span>
        ) : null}
        {shown?.fetchedAt ? (
          <span className="leaderboard-page__updated">
            {t("pages.leaderboards.updated", { time: fetchedLabel(shown.fetchedAt) })}
          </span>
        ) : null}
        {shown?.stale ? (
          <span className="leaderboard-page__stale">{t("pages.leaderboards.stale")}</span>
        ) : null}
        {selected.length >= 2 ? (
          <Button
            className="leaderboard-page__compare-btn brand-btn"
            type="primary"
            size="small"
            icon={<SwapOutlined />}
            onClick={handleCompare}
          >
            {t("pages.leaderboards.compare", { count: selected.length })}
          </Button>
        ) : null}
      </div>

      {failed ? (
        <Alert
          className="leaderboard-page__error"
          type="error"
          message={failure.untilTomorrow
            ? t("pages.playerError.daily_limit.description")
            : t(shown ? "pages.leaderboards.notUpdated" : "pages.leaderboards.error")}
          showIcon
        />
      ) : null}

      {!shown && !failed ? (
        <LeaderboardSkeleton label={t("pages.leaderboards.loading")} columns={columns} rows={PAGE_SIZE} />
      ) : null}

      {shown ? (
        <Table
          className="leaderboard-page__table"
          rowKey={rowKeyOf}
          rowSelection={rowSelection}
          columns={columns}
          dataSource={filtered}
          pagination={{ pageSize: PAGE_SIZE, showSizeChanger: false }}
          locale={{ emptyText: t(entries.length ? "pages.leaderboards.noMatch" : "pages.leaderboards.empty") }}
          scroll={{ x: 720 }}
          size="middle"
        />
      ) : null}

      {/* Below the standings, and the same component the build writes into the
          static file. Until it existed this page carried 43 crawlable words and
          Google fell back to putting the site footer in its search snippet. */}
      <LeaderboardIntro />
    </div>
  );
};

function rowKeyOf(row) {
  return row.accountId || `${row.rank}-${row.name}`;
}

export default translate(Leaderboard);
