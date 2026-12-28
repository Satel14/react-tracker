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

// The text of these is about our code, not about what happened.
const isOurBug = (error) => [TypeError, RangeError, ReferenceError, SyntaxError].some((kind) => error instanceof kind);

const failureBody = (error) => ({
  status: 200,
  message: (!isOurBug(error) && error?.message) || "Something went wrong",
  code: failureCode(error),
});

// HTTP 200 is how this API reports a caught error. "Busy" is the exception: it
// is over in seconds, and nothing on the way may remember it as an answer.
function sendFailure(res, error) {
  const body = failureBody(error);
  if (body.code === "busy") body.status = 503;
  return res.status(body.status).json(body);
}

module.exports = { failureCode, failureBody, sendFailure };
