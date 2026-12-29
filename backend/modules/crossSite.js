// A page on another site made this request by itself: an image, a frame, a
// script, or an address it told the browser to fetch ahead, which arrives as if
// somebody had typed it. Browsers say so on their own. A followed link is a
// document, and this site fetches no address of the API ahead.
const isEmbedded = (req) =>
  /prefetch/.test(req.get("sec-purpose") || "") ||
  (req.get("sec-fetch-site") === "cross-site" && req.get("sec-fetch-dest") !== "document");

module.exports = { isEmbedded };
