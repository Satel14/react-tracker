import React from "react";
import { Alert, Button } from "antd";

// Something did not load; with onRetry the visitor can ask for it again.
const RetryAlert = ({ type = "error", message, onRetry, t }) => (
  <Alert
    className="retry-alert"
    type={type}
    showIcon
    message={message}
    action={onRetry ? <Button size="small" onClick={onRetry}>{t("pages.playerError.retry")}</Button> : null}
  />
);

export default RetryAlert;
