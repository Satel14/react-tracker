import React from "react";
import PropTypes from "prop-types";
import { Dropdown } from "antd";
import { DownOutlined } from "@ant-design/icons";
import { getLanguage, translate } from "react-switch-lang";
import { useLocation, useNavigate } from "react-router-dom";
import { loadDictionary, openLanguage } from "./dictionary";
import { translationFor } from "../helpers/routeMeta";
import { writeStoredItem } from "../helpers/browserStorage";

const SetLanguage = ({ t }) => {
  const currentLang = getLanguage();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const handleSetLanguage = (key) => () => {
    writeStoredItem("lang", key);
    // On a page that exists in both languages the URL carries the language, so
    // switching in place would leave the address and the text disagreeing --
    // and the address is what gets shared.
    const target = translationFor(pathname, key);
    if (target) navigate(target);
    else openLanguage(key);
  };

  const items = [
    {
      key: "eng",
      label: "EN",
      className: currentLang === "en" ? "dropdown-lang-active" : "",
      onClick: handleSetLanguage("en"),
    },
    {
      key: "ua",
      label: "UA",
      className: currentLang === "ua" ? "dropdown-lang-active" : "",
      onClick: handleSetLanguage("ua"),
    },
  ];

  return (
    <Dropdown
      menu={{ items }}
      className="dropdown-lang"
      trigger={["click"]}
      autoFocus
      // The words are usually here by the time a language is picked.
      onOpenChange={(open) => {
        if (open) loadDictionary("ua");
      }}
    >
      <button type="button" aria-haspopup="menu" aria-label={`${t("menu.language")}: ${currentLang.toUpperCase()}`}>
        <span>
          {currentLang.toUpperCase()} <DownOutlined />
        </span>
      </button>
    </Dropdown>
  );
};

SetLanguage.propTypes = {
  t: PropTypes.func.isRequired,
};

export default translate(SetLanguage);
