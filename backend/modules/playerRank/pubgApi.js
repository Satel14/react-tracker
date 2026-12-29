const { spendCall } = require("./clientBudget");

const REQUEST_TIMEOUT_MS = 10 * 1000;

// PUBG does not count /matches against the key. It does count the season list,
// but that is one hourly request made on everybody's behalf.
const isMetered = (url) => !/\/matches\//.test(url);
const isCharged = (url) => isMetered(url) && !/\/seasons$/.test(url);

// PUBG said nothing about what was asked, so asking again later can change the
// answer. A 404, or any other refusal of the question itself, is an answer.
const isNoAnswer = (error) => {
  const status = Number(error?.status) || 0;
  return !status || status === 401 || status === 429 || status >= 500;
};

const failure = (message, details) => Object.assign(new Error(message), details);

const unreachable = (cause) =>
  failure("PUBG did not answer. Please try again in a minute.", { unreachable: true, cause });
const tooMany = (details) => failure("Rate Limit Reached", { status: 429, ...details });

function refusal(response) {
  const { status } = response;
  if (status === 404) return failure("Player not found", { status });
  if (status === 401) return failure("API Key Invalid", { status });
  if (status === 429) return tooMany();
  return failure(`PUBG API Error: ${response.statusText || status}`, { status });
}

function createPubgApiClient({ apiKey, onRateLimit, isPaused = () => false, timeoutMs = REQUEST_TIMEOUT_MS }) {
  return {
    // Rejects with `status` when PUBG refused, `unreachable` when it never
    // answered and `ownShare` when this visitor has used up theirs.
    async doRequest(url) {
      if (isMetered(url) && isPaused()) throw tooMany();
      if (isCharged(url) && !spendCall()) throw tooMany({ ownShare: true });

      let response;
      try {
        response = await fetch(url, {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: "application/vnd.api+json",
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw unreachable(error);
      }

      if (!response.ok) {
        if (response.status === 429 && typeof onRateLimit === "function") onRateLimit();
        throw refusal(response);
      }

      try {
        return await response.json();
      } catch (error) {
        throw unreachable(error);
      }
    },
  };
}

module.exports = {
  createPubgApiClient,
  isNoAnswer,
};
