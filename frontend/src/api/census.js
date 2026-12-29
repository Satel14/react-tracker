import { get } from "./fetch";

const KEEP_MS = 5 * 60 * 1000;
const kept = new Map();

// No toast: this backs a section of an article, and a section without numbers
// folds. One answer serves everybody who asks within a few minutes: a profile
// shows the standing in two places and builds both anew after every update.
export const getRankDistribution = (days = 7) => {
  const known = kept.get(days);
  if (known && Date.now() - known.at < KEEP_MS) return known.answer;

  const entry = { at: Date.now() };
  const forget = () => {
    if (kept.get(days) === entry) kept.delete(days);
  };
  entry.answer = get(`/census/distribution?days=${days}`, false).then(
    (body) => {
      if (!body?.data) forget();
      return body;
    },
    (error) => {
      forget();
      throw error;
    }
  );
  kept.set(days, entry);
  return entry.answer;
};

export default getRankDistribution;
