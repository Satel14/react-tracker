import React from "react";
import { translate } from "react-switch-lang";
import FavoritesList from "../component/FavoritesList";

const FavoritesPage = ({ t }) => (
  <div className="favoritespage">
    <h1>{t("pages.favorites.title")}</h1>
    <FavoritesList />
  </div>
);

export default translate(FavoritesPage);
