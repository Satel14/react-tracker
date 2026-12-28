import React from "react";
import { Alert, Button } from "antd";
import { matchFailureKind } from "../../helpers/matchError";

const MatchFailure = ({ failure, fallback, onRetry, t }) => {
  const kind = matchFailureKind(failure);
  return (
    <Alert
      type="error"
      showIcon
      message={kind ? t(`pages.match.failure.${kind}`) : fallback}
      // PUBG deletes old matches for good, so asking again cannot help.
      action={kind === "not_found" ? null : (
        <Button size="small" onClick={onRetry}>{t("pages.playerError.retry")}</Button>
      )}
    />
  );
};

export default MatchFailure;
