// Who has to agree before Google may count them: visitors from the EEA, the
// United Kingdom and Switzerland, and those whose country nobody knows.
const ASK_FIRST =
  " AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK" +
  " GB CH" +
  // Parts of Finland and France with codes of their own.
  " AX GF GP MF MQ RE YT" +
  // Cloudflare's word for a country it does not know, and for Tor.
  " XX T1 ";

export const mayCountUnasked = (country) => /^[A-Z]{2}$/.test(country || "") && !ASK_FIRST.includes(` ${country} `);

// What functions/_middleware.js tells the page about its visitor.
export const MAY_COUNT_UNASKED = "may-count-unasked";
export const MUST_ASK = "ask-first";
