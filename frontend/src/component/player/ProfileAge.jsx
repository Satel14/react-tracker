import React, { useEffect, useState } from "react";
import { getLanguage, translate } from "react-switch-lang";
import { timeAgo } from "../../helpers/sinceLastVisit";

const MINUTE = 60 * 1000;

const minutesFromNow = (wait, language) =>
  new Intl.RelativeTimeFormat(language === "ua" ? "uk" : "en").format(Math.ceil(wait / MINUTE), "minute");

// How old the numbers are and when they can change. Without it an Update that
// brings the same numbers back looks like a broken button.
const ProfileAge = ({ t, asOf, nextUpdateAt, stale = false, now = Date.now }) => {
  const known = Number.isFinite(asOf) && asOf > 0;
  const [, tick] = useState(0);

  useEffect(() => {
    if (!known) return undefined;
    const timer = setInterval(() => tick((count) => count + 1), MINUTE / 2);
    return () => clearInterval(timer);
  }, [known]);

  if (!known) return null;

  const language = getLanguage();
  const label = (key, values) => t(`pages.player.age.${key}`, values);
  const age = now() - asOf;
  const recent = age < MINUTE;
  const when = recent ? label("justNow") : timeAgo(age, language);

  const older = stale && !recent;
  let text = label(older ? "stale" : "updated", { when });
  if (Number.isFinite(nextUpdateAt)) {
    // Both times are the server's. A visitor's clock that runs late must not
    // stretch the wait past what the server itself said.
    const wait = Math.min(nextUpdateAt - now(), nextUpdateAt - asOf);
    const [waiting, ready] = older ? ["staleNext", "staleReady"] : ["next", "ready"];
    text += ` ${wait > 0 ? label(waiting, { when: minutesFromNow(wait, language) }) : label(ready)}`;
  }

  return <p className="profile-age">{text}</p>;
};

export default translate(ProfileAge);
