import React, { useEffect, useRef, useState } from "react";
import { Button } from "antd";
import { Link } from "react-router-dom";
import { translate } from "react-switch-lang";
import { CHOICE_KEY, CHOICE_OPENED, applyChoice, choose, hasToAsk, whenKnown } from "../helpers/cookieChoice";
import { localisedPath } from "../helpers/localisedPath";

const CookieRule = ({ t }) => {
  // `opener` is where the keyboard was when the visitor asked for this.
  const [banner, setBanner] = useState(() => ({ isOpen: hasToAsk(), opener: null }));
  const bannerRef = useRef(null);

  useEffect(() => {
    whenKnown(() => {
      applyChoice();
      // Open already, unless the edge had to be asked. One opened from the footer meanwhile stays.
      if (hasToAsk()) setBanner((now) => (now.isOpen ? now : { isOpen: true, opener: null }));
    });
    const onOpened = () => setBanner({ isOpen: true, opener: document.activeElement });
    const onAnswered = () => whenKnown(() => {
      applyChoice();
      setBanner({ isOpen: hasToAsk(), opener: null });
    });
    // Answered in another tab. Without a key the whole storage was wiped.
    const onStorage = ({ key }) => { if (key === null || key === CHOICE_KEY) onAnswered(); };
    // Answered while Back kept this page in memory: Safari and Firefox do not tell it.
    const onPageShow = ({ persisted }) => { if (persisted) onAnswered(); };
    window.addEventListener(CHOICE_OPENED, onOpened);
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener(CHOICE_OPENED, onOpened);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  useEffect(() => {
    if (banner.opener) bannerRef.current?.focus();
  }, [banner]);

  if (!banner.isOpen) return null;

  const answer = (choice) => {
    choose(choice);
    setBanner({ isOpen: false, opener: null });
    banner.opener?.focus();
  };

  return (
    <section
      className="site-cookie"
      aria-label={t("consent.label")}
      aria-describedby="site-cookie-question"
      tabIndex={-1}
      ref={bannerRef}
    >
      <p id="site-cookie-question">
        {t("consent.question")} <Link to={localisedPath("/privacy")}>{t("footer.privacy")}</Link>
      </p>
      <div className="site-cookie__buttons">
        <Button type="primary" onClick={() => answer("granted")}>{t("consent.accept")}</Button>
        <Button type="primary" onClick={() => answer("denied")}>{t("consent.decline")}</Button>
      </div>
    </section>
  );
};

export default translate(CookieRule);
