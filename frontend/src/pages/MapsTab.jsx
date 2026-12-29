import React, { useState } from "react";
import { Select } from "antd";
import { translate } from "react-switch-lang";
import AggregateHeatmap from "../component/charts/AggregateHeatmap";
import EmptyState from "../component/EmptyState";
import { MAP_META } from "../helpers/mapMeta";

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
            <Select className="maps-tab__select" value={selectedMap} onChange={setPicked} options={playedMaps} />
          </div>

          <AggregateHeatmap
            key={`${shard}:${accountId || playerName}`}
            rawMapName={selectedMap}
            matches={matches}
            shard={shard}
            accountId={accountId}
            playerName={playerName}
            t={t}
          />
        </>
      ) : (
        <EmptyState>{t("pages.maps.noMatches")}</EmptyState>
      )}
    </div>
  );
};

export default translate(MapsTab);
