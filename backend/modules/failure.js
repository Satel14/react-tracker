// What went wrong, as a word a page can act on. Messages are for people and
// change; pages used to match on them.
function failureCode(error) {
  const status = Number(error?.status);
  if (error?.unreachable || (status >= 500 && status !== 503)) return "unavailable";
  if (status === 503) return error.busy ? "busy" : "unavailable";
  if (status === 429) return "rate_limited";
  if (status === 404) return "not_found";
  return "error";
}

const failureBody = (error) => ({
  status: 200,
  message: error?.message || "Something went wrong",
  code: failureCode(error),
});

module.exports = { failureCode, failureBody };
