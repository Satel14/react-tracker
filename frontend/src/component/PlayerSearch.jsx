import React, { useEffect, useRef, useState, useTransition } from "react";
import { EnterOutlined, LoadingOutlined } from "@ant-design/icons";
import { Input } from "antd";
import { useNavigate } from "react-router-dom";
import { translate } from "react-switch-lang";
import { getPlayerSteamName } from "../api/player";
import { isSteamLink, steamLinkTarget } from "../helpers/steamLink";
import openNotification from "./Notification";
import SteamIcon from "./icons/SteamIcon";
import XboxIcon from "./icons/XboxIcon";
import PlaystationIcon from "./icons/PlaystaionIcon";
import KakaoIcon from "./icons/KakaoIcon";
import StadiaIcon from "./icons/StadiaIcon";

const PLATFORMS = [
  { value: "steam", label: "Steam", icon: <SteamIcon /> },
  { value: "xbox", label: "Xbox", icon: <XboxIcon /> },
  { value: "psn", label: "PSN", icon: <PlaystationIcon /> },
  { value: "stadia", label: "Stadia", icon: <StadiaIcon /> },
  { value: "kakao", label: "Kakao", icon: <KakaoIcon /> },
];

const PROBLEMS = {
  steamId: "pages.playerError.elsewhere.steamId",
  notFound: "pages.search.steamLink.notFound",
  failed: "pages.search.steamLink.failed",
};

// Long enough to stand beside the numbers of a slow lookup.
const GUESS_NOTICE_SEC = 20;
let closeGuessNotice;

const readSteamLink = async (link) => {
  try {
    return steamLinkTarget(await getPlayerSteamName(link));
  } catch (error) {
    // 422 is the server refusing the text itself, not a check that went wrong.
    return { problem: error?.status === 422 ? "notFound" : "failed" };
  }
};

// The profile page is a file of its own, asked for while the visitor types.
const preloadProfile = () => {
  import("../pages/PlayerPage").catch(() => {});
};

const onEnterOrSpace = (action) => (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  action();
};

const PlayerSearch = ({ t }) => {
  const navigate = useNavigate();
  const [platform, setPlatform] = useState("steam");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState(null);
  const [isReading, setIsReading] = useState(false);
  // From the search until the profile is there or the visitor has turned back.
  const [isOpening, startOpening] = useTransition();
  const busy = isReading || isOpening;
  // The Steam link being read. An edit or leaving the page clears it, and an
  // answer about a link that is no longer here is dropped.
  const pendingLink = useRef(null);

  useEffect(() => {
    // The visitor is at the box again: the last guess is not on screen any more.
    closeGuessNotice?.();
    return () => { pendingLink.current = null; };
  }, []);

  const startOver = () => {
    pendingLink.current = null;
    setIsReading(false);
    setProblem(null);
  };

  const open = (name) => {
    const player = `${platform}/${encodeURIComponent(name)}`;
    // The address changes before the profile's code has arrived, and this page
    // stays on screen in between.
    if (window.location.pathname === `/player/${player}`) return;
    startOpening(() => navigate(`/player/${player}`));
  };

  const search = async () => {
    const query = text.trim();
    if (!query || pendingLink.current) return;

    if (platform !== "steam" || !isSteamLink(query)) {
      open(query);
      return;
    }

    const asked = { pathname: window.location.pathname };
    pendingLink.current = asked;
    setProblem(null);
    setIsReading(true);
    const target = await readSteamLink(query);
    if (pendingLink.current !== asked) return;
    pendingLink.current = null;
    setIsReading(false);
    setProblem(target.problem || null);

    // The visitor may have chosen another page, whose code is still loading.
    if (target.problem || window.location.pathname !== asked.pathname) return;
    open(target.name);
    closeGuessNotice = openNotification(
      "info",
      t("pages.search.steamLink.searched", { name: target.name }),
      t("pages.search.steamLink.guess"),
      { duration: GUESS_NOTICE_SEC },
    );
  };

  const placeholder = t(`pages.search.${platform}`);

  return (
    <>
      <div className="chooser">
        <div className="choose-platform" role="radiogroup" aria-label={t("pages.search.platform")}>
          {PLATFORMS.map(({ value, label, icon }) => {
            const choose = () => {
              startOver();
              setPlatform(value);
            };
            return (
              <div
                key={value}
                className={value === platform ? "active" : ""}
                onClick={choose}
                onKeyDown={onEnterOrSpace(choose)}
                role="radio"
                tabIndex={0}
                aria-checked={value === platform}
                title={label}
              >
                {icon}
              </div>
            );
          })}
        </div>
        {/* Search semantics, not decoration. Google flagged this site for
            "phishing during user login" -- there is no login here, and a field
            that declares itself a search and refuses autofill is not one a
            password heuristic reads as a credential prompt. */}
        <Input
          size="large"
          type="search"
          name="q"
          autoComplete="off"
          aria-label={placeholder}
          placeholder={placeholder}
          value={text}
          onFocus={preloadProfile}
          onChange={(e) => {
            startOver();
            setText(e.target.value);
          }}
          onPressEnter={search}
        />
        <div
          className="enter-search"
          onClick={search}
          onKeyDown={onEnterOrSpace(search)}
          role="button"
          tabIndex={0}
          aria-label={t("other.words.viewStats")}
          aria-busy={busy}
        >
          {busy ? <LoadingOutlined /> : <EnterOutlined />}
        </div>
      </div>
      {problem ? <p className="search-problem" role="alert">{t(PROBLEMS[problem])}</p> : null}
    </>
  );
};

export default translate(PlayerSearch);
