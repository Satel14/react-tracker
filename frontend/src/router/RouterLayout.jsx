import React, { useState, useEffect, Suspense } from "react";
import ErrorPage from "../pages/ErrorPage";
import { Route, Routes, useLocation } from "react-router-dom";
import { Spin } from "antd";
import { LoadingOutlined } from "@ant-design/icons";
import routes from "./routes";
import Navbar from "../component/Navbar";
import Footer from "../component/Footer";
import CookieRules from "../component/CookieRule";
import RouteErrorBoundary from "../component/RouteErrorBoundary";
import { savedTheme } from "../component/config/themes";
import { showPage, startCounting } from "../helpers/analytics";
import { useAddressLanguage } from "../Language/useAddressLanguage";
import { useDocumentTitle } from "./useDocumentTitle";
import { usePageStart } from "./usePageStart";
import "../style/style.scss";

const RouteFallback = () => (
  <div className="content__loading">
    <Spin indicator={<LoadingOutlined style={{ fontSize: 28, color: "#fde82b" }} spin />} />
  </div>
);

// A route may bring its own fallback, and then it gets its own boundary: React
// uses the nearest one, so the outer spinner never runs for it. /leaderboards
// does this because the spinner throws away a prerendered page for a frame and
// everything below the swap moves twice -- 0.14 of that page's CLS.
const routeElement = (route) => {
  const element = <route.component />;
  if (!route.fallback) return element;
  const Fallback = route.fallback;
  return <Suspense fallback={<Fallback />}>{element}</Suspense>;
};

const RouterLayout = () => {
  const location = useLocation();
  const [currentTheme, setCurrentTheme] = useState(savedTheme);
  const languageReady = useAddressLanguage(location.pathname);
  const mainRef = usePageStart();
  useDocumentTitle(location.pathname);

  useEffect(() => {
    // Expose theme setter for legacy SetTheme component
    window.App = {
      changeTheme: (theme) => setCurrentTheme(theme)
    };
    return () => {
      delete window.App;
    };
  }, []);

  const { pathname, search } = location;
  const isChromeless = pathname.startsWith("/overlay/");

  // The overlay is a source in OBS that runs for hours, not a visit.
  useEffect(() => {
    if (isChromeless) return;
    showPage({ pathname, search });
    startCounting();
  }, [isChromeless, pathname, search]);

  const page = languageReady ? (
    <RouteErrorBoundary resetKey={location.pathname}>
      <Suspense fallback={<RouteFallback />}>
        <Routes location={location}>
          {routes.map((route) => (
            <Route
              key={route.path}
              path={route.path}
              element={routeElement(route)}
            />
          ))}
          <Route path="*" element={<ErrorPage />} />
        </Routes>
      </Suspense>
    </RouteErrorBoundary>
  ) : (
    <RouteFallback />
  );

  if (isChromeless) return <div className="app app--chromeless">{page}</div>;

  return (
    <div className={"app " + currentTheme}>
      <Navbar />
      <main className="content" ref={mainRef} tabIndex={-1}>
        {page}
      </main>
      <Footer />
      <CookieRules />
    </div>
  );
};

export default RouterLayout;
