import React, { useRef, useState } from "react";
import PropTypes from "prop-types";
import { Dropdown } from "antd";
import { DownOutlined } from "@ant-design/icons";
import { getLanguage, translate } from "react-switch-lang";
import { useLocation, useNavigate } from "react-router-dom";
import { applyLanguage, languageAt, loadDictionary } from "./dictionary";
import { translationFor } from "../helpers/routeMeta";
import { writeStoredItem } from "../helpers/browserStorage";

const SetLanguage = ({ t }) => {
  const currentLang = getLanguage();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef(null);
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const handleSetLanguage = (key) => (info) => {
    writeStoredItem("lang", key);
    // On a page that exists in both languages the URL carries the language, so
    // switching in place would leave the address and the text disagreeing --
    // and the address is what gets shared.
    const target = translationFor(pathname, key);
    if (target) navigate(target);
    // Asked again when the words are here: another page may be open by then.
    else loadDictionary(key).then(() => applyLanguage(languageAt(window.location.pathname)));
    // Without this the Enter that chose the language also presses the button.
    info?.domEvent?.preventDefault();
    buttonRef.current?.focus();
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
      onOpenChange={(next) => {
        setOpen(next);
        // The words are usually here by the time a language is picked.
        if (next) loadDictionary("ua");
      }}
    >
      <button
        type="button"
        ref={buttonRef}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t("menu.language")}: ${currentLang.toUpperCase()}`}
      >
        <span>
          {currentLang.toUpperCase()}
          <DownOutlined />
        </span>
      </button>
    </Dropdown>
  );
};

SetLanguage.propTypes = {
  t: PropTypes.func.isRequired,
};

export default translate(SetLanguage);
