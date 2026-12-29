import React from "react";
import { matchFailureKind } from "../../helpers/matchError";
import RetryAlert from "../RetryAlert";

// Asking again cannot bring these.
const FINAL = ["not_found", "no_replay", "daily_limit"];

const MatchFailure = ({ failure, fallback, onRetry, t }) => {
  const kind = matchFailureKind(failure);
  return (
    <RetryAlert
      message={kind ? t(`pages.match.failure.${kind}`) : fallback}
      onRetry={FINAL.includes(kind) ? undefined : onRetry}
      t={t}
    />
  );
};

export default MatchFailure;
