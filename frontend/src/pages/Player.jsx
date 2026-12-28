import React from "react";
import { Row, Col } from "antd";
import { translate } from "react-switch-lang";
import PlayerSearch from "../component/PlayerSearch";

const Player = ({ t }) => (
  <div className="mainpage">
    <Row className="mainpage__hero" style={{ justifyContent: "center" }}>
      <Col xs={24} sm={22} md={18} lg={15}>
        <div className="mainpage_left">
          <header className="home-heading">
            <h1>{t("pages.search.title")}</h1>
            <p>{t("pages.search.subtitle")}</p>
          </header>
          <PlayerSearch />
        </div>
      </Col>
    </Row>
  </div>
);

export default translate(Player);
