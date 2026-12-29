const { spendCall } = require("./clientBudget");

const REQUEST_TIMEOUT_MS = 10 * 1000;

// PUBG does not count /matches against the key, and the season list is one
// hourly request made on everybody's behalf.
const isCharged = (url) => !/\/matches\/|\/seasons$/.test(url);

const failure = (message, details) => Object.assign(new Error(message), details);

const unreachable = (cause) =>
  failure("PUBG did not answer. Please try again in a minute.", { unreachable: true, cause });

function refusal(response) {
  const { status } = response;
  if (status === 404) return failure("Player not found", { status });
  if (status === 401) return failure("API Key Invalid", { status });
  if (status === 429) return failure("Rate Limit Reached", { status });
  return failure(`PUBG API Error: ${response.statusText || status}`, { status });
}

function createPubgApiClient({ apiKey, onRateLimit, timeoutMs = REQUEST_TIMEOUT_MS }) {
  return {
    // Rejects with `status` when PUBG refused and `unreachable` when it never
    // answered.
    async doRequest(url) {
      if (isCharged(url) && !spendCall()) throw failure("Rate Limit Reached", { status: 429 });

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
};
