import { lazy } from "react";
import ErrorPage from "../pages/ErrorPage";
import Main from "../pages/Main";
// Prerendered routes are imported statically on purpose. Their article is
// already in the static HTML; loading the component lazily makes React render
// a spinner for one frame and throw that article away, which moved CLS from
// 0.001 to 0.164 on /ranks. See eagerRoutes.test.js.
import Help from "../pages/Help";
import Ranks from "../pages/Ranks";
import RankPoints from "../pages/RankPoints";
import RankedLobbies from "../pages/RankedLobbies";
import StatsByRank from "../pages/StatsByRank";
import Privacy from "../pages/Privacy";
import LeaderboardStatic from "../component/leaderboard/LeaderboardIntro";

const PlayerPage = lazy(() => import("../pages/PlayerPage"));
const Player = lazy(() => import("../pages/Player"));
const FavoritesPage = lazy(() => import("../pages/Favorites"));
const BugReportPage = lazy(() => import("../pages/BugReportPage"));
const Compare = lazy(() => import("../pages/Compare"));
const Overlay = lazy(() => import("../pages/Overlay"));
const MatchReplayPage = lazy(() => import("../pages/MatchReplayPage"));
const Leaderboard = lazy(() => import("../pages/Leaderboard"));

const routes = [
  {
    path: "/",
    component: Main,
    exact: true,
  },
  {
    path: "/404",
    component: ErrorPage,
    exact: true,
  },
  {
    path: "/help",
    component: Help,
    exact: true,
  },
  {
    path: "/player/:platform/:gameId",
    component: PlayerPage,
    exact: true,
  },
  {
    path: "/player",
    component: Player,
    exact: true,
  },
  {
    path: "/favorites",
    component: FavoritesPage,
    exact: true,
  },
  {
    path: "/leaderboards",
    component: Leaderboard,
    // This page keeps its lazy import -- antd's Table is 266KB and no other
    // route needs it -- so it needs a fallback that is not the bare spinner.
    // The spinner wipes the prerendered shell for a frame, which cost 0.14 CLS
    // on its own. This is the very component the build writes into
    // leaderboards.html, so the frame is the file.
    fallback: LeaderboardStatic,
    exact: true,
  },
  {
    path: "/ranks",
    component: Ranks,
    exact: true,
  },
  // Same component, read from the ua dictionary. The language comes from the
  // URL rather than from localStorage -- see languageForPath in routeMeta.
  {
    path: "/ua/ranks",
    component: Ranks,
    exact: true,
  },
  {
    path: "/rank-points",
    component: RankPoints,
    exact: true,
  },
  // Same component, read from the ua dictionary. The language comes from the
  // URL rather than from localStorage -- see languageForPath in routeMeta.
  {
    path: "/ua/rank-points",
    component: RankPoints,
    exact: true,
  },
  {
    path: "/ranked-lobbies",
    component: RankedLobbies,
    exact: true,
  },
  // Same component, read from the ua dictionary. The language comes from the
  // URL rather than from localStorage -- see languageForPath in routeMeta.
  {
    path: "/ua/ranked-lobbies",
    component: RankedLobbies,
    exact: true,
  },
  {
    path: "/stats-by-rank",
    component: StatsByRank,
    exact: true,
  },
  // Same component, read from the ua dictionary. The language comes from the
  // URL rather than from localStorage -- see languageForPath in routeMeta.
  {
    path: "/ua/stats-by-rank",
    component: StatsByRank,
    exact: true,
  },
  {
    path: "/privacy",
    component: Privacy,
    exact: true,
  },
  {
    path: "/ua/privacy",
    component: Privacy,
    exact: true,
  },
  {
    path: "/bugreport",
    component: BugReportPage,
    exact: true,
  },
  {
    path: "/compare",
    component: Compare,
    exact: true,
  },
  {
    path: "/overlay/:platform/:gameId",
    component: Overlay,
    exact: true,
  },
  {
    path: "/match/:platform/:matchId/replay",
    component: MatchReplayPage,
    exact: true,
  },
];

export default routes;
