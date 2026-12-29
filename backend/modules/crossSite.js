// A page on another site made this request by itself: an image, a frame, a
// script. Browsers say so on their own. A followed link is a document.
const isEmbedded = (req) =>
  req.get("sec-fetch-site") === "cross-site" && req.get("sec-fetch-dest") !== "document";

module.exports = { isEmbedded };
