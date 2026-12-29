import React from "react";
import { Link, useLocation } from "react-router-dom";
import { translate } from "react-switch-lang";

// How many list items (i1, i2...) and paragraphs (p1, p2...) a section has in
// the dictionaries. privacyCopy.test.js holds the text to the code it is about.
const SECTIONS = [
  { key: "browser", paragraphs: 2 },
  { key: "server", items: 6 },
  { key: "sources", paragraphs: 2 },
  { key: "analytics", paragraphs: 4 },
  { key: "others", items: 6 },
  { key: "removal", paragraphs: 1 },
];

const numbered = (letter, count = 0) => Array.from({ length: count }, (_, index) => `${letter}${index + 1}`);

const Privacy = ({ t }) => {
  const { pathname } = useLocation();

  return (
    <div className="content privacy-page">
      <h1>{t("pages.privacy.title")}</h1>
      <p className="privacy-page__intro">{t("pages.privacy.intro")}</p>
      {pathname === "/ua/privacy"
        ? <Link to="/privacy" lang="en">Read in English</Link>
        : <Link to="/ua/privacy" lang="uk">Читати українською</Link>}

      {SECTIONS.map(({ key, items, paragraphs }) => (
        <section key={key}>
          <h2>{t(`pages.privacy.${key}.heading`)}</h2>
          {items && <ul>{numbered("i", items).map((item) => <li key={item}>{t(`pages.privacy.${key}.${item}`)}</li>)}</ul>}
          {numbered("p", paragraphs).map((paragraph) => <p key={paragraph}>{t(`pages.privacy.${key}.${paragraph}`)}</p>)}
        </section>
      ))}
      <Link to="/bugreport">{t("pages.privacy.removal.link")}</Link>
    </div>
  );
};

export default translate(Privacy);
