import React from "react";
import { Alert, Button } from "antd";
import { matchFailureKind } from "../../helpers/matchError";

// Asking again cannot bring these.
const FINAL = ["not_found", "no_replay"];

const MatchFailure = ({ failure, fallback, onRetry, t }) => {
  const kind = matchFailureKind(failure);
  return (
    <Alert
      className="match-failure"
      type="error"
      showIcon
      message={kind ? t(`pages.match.failure.${kind}`) : fallback}
      action={FINAL.includes(kind) ? null : (
        <Button size="small" onClick={onRetry}>{t("pages.playerError.retry")}</Button>
      )}
    />
  );
};

export default MatchFailure;
