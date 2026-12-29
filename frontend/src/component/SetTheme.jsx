import React, { useState, useEffect, useRef } from 'react';
import themes, { savedTheme } from './config/themes'
import { Dropdown } from 'antd'
import { FormatPainterOutlined } from "@ant-design/icons";
import { translate } from "react-switch-lang";
import { readStoredItem, writeStoredItem } from "../helpers/browserStorage";

const SetTheme = ({ t }) => {
  const [currentTheme, setCurrentTheme] = useState(savedTheme);
  const [open, setOpen] = useState(false);
  const buttonRef = useRef(null);

  useEffect(() => {
    const localTheme = readStoredItem('theme');
    if (localTheme && themes[localTheme] && window.App) {
      window.App.changeTheme(localTheme);
    }
  }, []);

  const handleSetTheme = (key) => (info) => {
    setCurrentTheme(key);
    writeStoredItem('theme', key);
    if (window.App) {
      window.App.changeTheme(key);
    }
    // Without this the Enter that chose the theme also presses the button.
    info?.domEvent?.preventDefault();
    buttonRef.current?.focus();
  };

  const items = Object.keys(themes).map((key) => ({
    key,
    label: <div className="theme-swatch" style={{ background: themes[key] }}>{t(`menu.themes.${key}`)}</div>,
    "aria-current": currentTheme === key,
    onClick: handleSetTheme(key),
  }));

  return (
    <Dropdown
      menu={{ items, selectedKeys: [currentTheme] }}
      className="dropdown-theme"
      trigger={["click"]}
      autoFocus
      onOpenChange={setOpen}
    >
      <button
        type="button"
        ref={buttonRef}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t("menu.theme")}: ${t(`menu.themes.${currentTheme}`)}`}
      >
        <FormatPainterOutlined
          style={{ color: themes[currentTheme] }}
        />
      </button>
    </Dropdown>
  );
};

export default translate(SetTheme);
