import React from "react";
import { Link } from "react-router-dom";
import { translate } from "react-switch-lang";
import { localisedPath } from "../../helpers/localisedPath";

const HomeGuideLinks = ({ t }) => (
  <nav className="home-guide-links" aria-label={t("pages.main.guides.label")}>
    <Link to={localisedPath("/ranks")}>{t("pages.main.guides.ranks")}</Link>
    <span aria-hidden="true">·</span>
    <Link to={localisedPath("/rank-points")}>{t("pages.main.guides.rankPoints")}</Link>
  </nav>
);

export default translate(HomeGuideLinks);
