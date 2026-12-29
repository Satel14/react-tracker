import React, { lazy, Suspense, useState } from "react";
import { Select } from "antd";
import { translate } from "react-switch-lang";
import EmptyState from "../component/EmptyState";
import { SkeletonTile } from "../component/Skeleton";
import { MAP_META } from "../helpers/mapMeta";

// Most visitors of a profile never open this tab.
const AggregateHeatmap = lazy(() => import("../component/charts/AggregateHeatmap"));

// The heatmap's own boxes, so the map does not move when the code arrives.
const HeatmapPlaceholder = () => (
  <div className="aggregate-heatmap" aria-hidden="true">
    <div className="aggregate-heatmap__controls">
      <SkeletonTile variant="chip" />
      <SkeletonTile variant="chip" />
      <SkeletonTile variant="chip" />
      <span className="aggregate-heatmap__count">&nbsp;</span>
    </div>
    <div className="map-stage"><span className="skeleton map-stage__bg" /></div>
  </div>
);

const MapsTab = ({ matches = [], shard, accountId, playerName, t }) => {
  // An arena or a brand-new map has no picture here to draw on.
  const drawable = matches.filter((m) => m && MAP_META[m.rawMapName]);
  const playedMaps = Array.from(
    new Map(
      drawable.map((m) => [m.rawMapName, { value: m.rawMapName, label: m.mapName || m.rawMapName }])
    ).values()
  );
  const [picked, setPicked] = useState(null);
  const selectedMap = playedMaps.some(({ value }) => value === picked) ? picked : playedMaps[0]?.value;

  return (
    <div className="maps-tab">
      <p className="maps-tab__description">{t("pages.maps.description")}</p>

      {selectedMap ? (
        <>
          <div className="maps-tab__controls">
            <span className="maps-tab__label">{t("pages.maps.selectMap")}</span>
            <Select className="maps-tab__select" aria-label={t("pages.maps.selectMap")} value={selectedMap} onChange={setPicked} options={playedMaps} />
          </div>

          <Suspense fallback={<HeatmapPlaceholder />}>
            <AggregateHeatmap
              key={`${shard}:${accountId || playerName}`}
              rawMapName={selectedMap}
              matches={matches}
              shard={shard}
              accountId={accountId}
              playerName={playerName}
              t={t}
            />
          </Suspense>
        </>
      ) : (
        <EmptyState>{t("pages.maps.noMatches")}</EmptyState>
      )}
    </div>
  );
};

export default translate(MapsTab);
