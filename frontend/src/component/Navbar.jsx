import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import PropTypes from "prop-types";
import { Menu, Badge } from "antd";
import { translate } from "react-switch-lang";
import {
  HomeOutlined,
  TrophyOutlined,
  CrownOutlined,
  HeartOutlined,
  QuestionCircleOutlined,
  MenuOutlined,
  CloseOutlined,
} from "@ant-design/icons";
import { Link, useLocation, useNavigate } from "react-router-dom";
import SetLanguage from "../Language/SetLanguage";
import SetTheme from './SetTheme';
import { FAVORITES_UPDATED_EVENT, getFavoritesCount } from "../cookie/store";
import { localisedPath } from "../helpers/localisedPath";
import { routeMetaFor } from "../helpers/routeMeta";

// One descriptor per destination. The desktop menus, the phone drawer and the
// selected-key effect all read from these, so a path cannot drift between the
// three places that used to spell it out separately. aria-hidden, because antd
// names its icons and a link would read "question-circle Help".
const navItems = [
  { key: "main", path: "/", icon: <HomeOutlined aria-hidden="true" /> },
  { key: "favorites", path: "/favorites", icon: <HeartOutlined aria-hidden="true" /> },
  { key: "help", path: "/help", icon: <QuestionCircleOutlined aria-hidden="true" /> },
];

const rightNavItems = [
  { key: "leaderboards", path: "/leaderboards", icon: <TrophyOutlined aria-hidden="true" /> },
  { key: "ranks", path: "/ranks", icon: <CrownOutlined aria-hidden="true" /> },
];

const allNavItems = [...navItems, ...rightNavItems];

const localised = (item) => ({ ...item, path: localisedPath(item.path) });

const MOBILE_BREAKPOINT = 960;

// Links activate on Enter alone. These rows were divs with a Space handler, so
// without this Space silently stops working for keyboard users.
const activateOnSpace = (e) => {
  if (e.key === " ") {
    e.preventDefault();
    e.currentTarget.click();
  }
};

const Navbar = ({ t }) => {
  const [current, setCurrent] = useState("home");
  const [favoritesCount, setFavoritesCount] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= MOBILE_BREAKPOINT);
  const barRef = useRef(null);
  const burgerRef = useRef(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    // The Ukrainian guide is the same menu entry as the English one.
    const page = routeMetaFor(location.pathname)?.translationOf || location.pathname;
    const match = allNavItems.find((item) => item.path === page);
    setCurrent(match ? match.key : "");
    setMobileOpen(false);
  }, [location]);

  useEffect(() => {
    const loadFavoritesCount = async () => {
      const count = await getFavoritesCount();
      setFavoritesCount(count);
    };

    loadFavoritesCount();

    const onFavoritesUpdated = () => {
      loadFavoritesCount();
    };

    const onStorageUpdated = (event) => {
      if (event.key === "favorites") {
        loadFavoritesCount();
      }
    };

    window.addEventListener(FAVORITES_UPDATED_EVENT, onFavoritesUpdated);
    window.addEventListener("storage", onStorageUpdated);

    return () => {
      window.removeEventListener(FAVORITES_UPDATED_EVENT, onFavoritesUpdated);
      window.removeEventListener("storage", onStorageUpdated);
    };
  }, []);

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth <= MOBILE_BREAKPOINT;
      setIsMobile(mobile);
      if (!mobile) setMobileOpen(false);
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // While the phone menu is open the rest of the page is only its backdrop: it
  // does not scroll and nothing in it can be reached. A layout effect, so the
  // page is free again before a navigation moves focus into it.
  useLayoutEffect(() => {
    if (!mobileOpen) return undefined;
    const bar = barRef.current;
    const behind = [...bar.parentElement.children].filter((element) => element !== bar);
    const onKeyDown = (event) => {
      // An open theme or language list closes first, by itself.
      if (event.key !== "Escape" || bar.querySelector(".ant-dropdown-open")) return;
      setMobileOpen(false);
      burgerRef.current?.focus();
    };

    document.body.style.overflow = "hidden";
    behind.forEach((element) => { element.inert = true; });
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = "";
      behind.forEach((element) => { element.inert = false; });
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileOpen]);

  // The badge wraps the link rather than the other way round: its count sits
  // outside the anchor, so it stays out of the link's accessible name.
  const menuLabel = ({ key, path }) => {
    const link = <Link to={path}>{t(`menu.${key}`)}</Link>;
    if (key !== "favorites") return link;
    return (
      <Badge
        count={favoritesCount}
        size="small"
        showZero={false}
        overflowCount={99}
        className="navbar__favorites-badge"
      >
        {link}
      </Badge>
    );
  };

  const toMenuItem = ({ key, icon, path }) => ({
    key,
    icon,
    label: menuLabel({ key, path }),
    // The anchor handles clicks on the label itself. Ant Design renders the icon
    // as a sibling of the label span and pads the item, and the anchor's overlay
    // is trapped inside that span -- so this catches the icon and the padding,
    // which would otherwise look clickable and do nothing.
    onClick: ({ domEvent }) => {
      if (domEvent?.target?.closest?.("a")) return;
      navigate(path);
    },
  });

  const items = navItems.map(localised).map(toMenuItem);
  const rightItems = rightNavItems.map(localised).map(toMenuItem);

  return (
    <div className="navbar" ref={barRef}>
      {!isMobile && (
        <>
          <Menu
            selectedKeys={[current]}
            mode="horizontal"
            items={items}
          />

          <Link
            className="navbar__logo"
            to="/"
            onKeyDown={activateOnSpace}
          >
            <span className="navbar__logo-main">PUBG</span>
            <span className="navbar__logo-tracker">.TRACKER</span>
          </Link>

          <Menu
            selectedKeys={[current]}
            mode="horizontal"
            className="right-menu"
            items={rightItems}
          />
          <div className="navbar_theme">
            <SetTheme />
          </div>
          <div className="navbar_lang">
            <SetLanguage />
          </div>
        </>
      )}

      {isMobile && (
        <>
          <Link
            className="navbar__logo"
            to="/"
            onKeyDown={activateOnSpace}
          >
            <span className="navbar__logo-main">PUBG</span>
            <span className="navbar__logo-tracker">.TRACKER</span>
          </Link>

          <button
            className="navbar__burger"
            type="button"
            ref={burgerRef}
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label={t("menu.label")}
            aria-expanded={mobileOpen}
            aria-controls="navbar-menu"
          >
            {mobileOpen ? <CloseOutlined /> : <MenuOutlined />}
          </button>

          {/* Mounted whether or not the drawer is open: Google crawls at a phone
              viewport, where these are the only nav anchors on the page. Behind
              `mobileOpen` they would exist for nobody but a tap. */}
          <div
            className={`navbar__mobile-overlay ${mobileOpen ? "" : "navbar__mobile-overlay--closed"}`}
            onClick={(e) => {
              if (e.target === e.currentTarget) setMobileOpen(false);
            }}
          >
            <nav id="navbar-menu" className="navbar__mobile-drawer" aria-label={t("menu.label")}>
              <div className="navbar__mobile-items">
                {allNavItems.map(localised).map(({ key, path, icon }) => (
                  <Link
                    key={key}
                    to={path}
                    className={`navbar__mobile-item ${current === key ? "active" : ""}`}
                    // Navigating closes the drawer through the location effect,
                    // but tapping the route you are already on changes no
                    // location -- so close it here too.
                    onClick={() => setMobileOpen(false)}
                    onKeyDown={activateOnSpace}
                  >
                    {icon}
                    <span>{t(`menu.${key}`)}</span>
                  </Link>
                ))}
              </div>
              <div className="navbar__mobile-controls">
                <SetTheme />
                <SetLanguage />
              </div>
            </nav>
          </div>
        </>
      )}
    </div>
  );
};

Navbar.propTypes = {
  t: PropTypes.func.isRequired,
};

export default translate(Navbar);
