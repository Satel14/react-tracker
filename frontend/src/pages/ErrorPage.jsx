import React from "react";
import { Button } from "antd";
import { useNavigate } from "react-router-dom";
import { translate } from "react-switch-lang";

const ErrorPage = ({ t }) => {
  const navigate = useNavigate();
  return (
    <div className="content errorpage">
      <h1>{t("pages.notFound.title")}</h1>
      <div>{t("pages.notFound.text")}</div>
      <Button type="primary" onClick={() => navigate("/")}>
        {t("pages.notFound.home")}
      </Button>
    </div>
  );
};

export default translate(ErrorPage);
