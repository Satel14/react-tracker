import React, { useState, useEffect } from "react";
import { FieldTimeOutlined, TeamOutlined } from "@ant-design/icons";
import CountUp from "react-countup";
import { Row, Col } from "antd";
import { translate } from "react-switch-lang";
import { m } from "framer-motion";
import HistoryChecking from "../component/HistoryChecking";
import PlayerSearch from "../component/PlayerSearch";
import HomeIntro from "../component/home/HomeIntro";
import HomeHeading from "../component/home/HomeHeading";
import HomeGuideLinks from "../component/home/HomeGuideLinks";
import { getLiveSnapshot } from '../api/player'

const Main = ({ t }) => {
  const [liveStats, setLiveStats] = useState(null);

  useEffect(() => {
    let isMounted = true;

    const fetchLiveData = async () => {
      try {
        const response = await getLiveSnapshot();
        const payload = response?.data?.data || response?.data || null;
        if (isMounted && payload) {
          setLiveStats(payload);
        }
      } catch (_e) {
        // keep fallback UI values if request fails
      }
    };

    fetchLiveData();
    const intervalId = setInterval(fetchLiveData, 60 * 1000);

    return () => {
      isMounted = false;
      clearInterval(intervalId);
    };
  }, []);

  const seasonLabel = liveStats?.season?.label || t("other.words.season");
  const endsInDays = liveStats?.season?.endsInDays;
  const playersOnlineValue = Number(liveStats?.playersOnline?.value);
  const hasPlayersOnline = liveStats?.playersOnline?.value != null && Number.isFinite(playersOnlineValue);
  const hasSeasonCountdown = endsInDays != null && Number.isFinite(Number(endsInDays));
  const isEstimatedSeasonCountdown = Boolean(liveStats?.season?.isEstimated);



  return (
    <div className="content mainpage">
      <Row className="mainpage__hero" style={{ justifyContent: "center" }}>
        <Col xs={24} sm={22} md={18} lg={15}>
          <div className="mainpage_left">
            <HomeHeading />
            <PlayerSearch />

            <HomeGuideLinks />

            <div className="mainpage_left__stats">
              <m.div
                className="mainpage_left__stats__seasonend"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.5, delay: 0.1 }}
              >
                <FieldTimeOutlined />
                <div>
                  {seasonLabel}
                  <span>
                    {t("other.words.endsIn")}: {""}
                    <span>
                      {hasSeasonCountdown
                        ? `${isEstimatedSeasonCountdown ? "~ " : ""}${t("other.words.leftDays", { days: Number(endsInDays) })}`
                        : t("other.words.notAvailable")}
                    </span>
                  </span>
                </div>
              </m.div>
              <m.div
                className="mainpage_left__stats__playeronline"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.5, delay: 0.25 }}
              >
                <TeamOutlined />
                <div>
                  {t("other.words.playersOnline")}
                  <span>
                    {t("other.words.playersOnline")} :{" "}
                    {hasPlayersOnline ? (
                      <CountUp separator="," end={playersOnlineValue} duration={1.4} />
                    ) : (
                      t("other.words.notAvailable")
                    )}
                  </span>
                </div>
              </m.div>
            </div>
            <div className="history-list">
              <HistoryChecking />
            </div>
          </div>
        </Col>
      </Row>
      {/* The same component the build renders into index.html. Under the
          search and the history rather than above them: the box is what
          people came for, and this is what the page has to say to someone who
          arrived from a search result and has never seen the site. The hero
          above keeps a screen of its own, so this starts below the fold. */}
      <Row className="mainpage__body" style={{ justifyContent: "center" }}>
        <Col xs={24} sm={22} md={20} lg={19}>
          <HomeIntro />
        </Col>
      </Row>
    </div>
  );
};

export default translate(Main);
