const ArticlesController = require("../controllers/articles");
const EmailController = require("../controllers/email");
const { asyncRoutes } = require("../modules/asyncRoute");
const { bugReportLimiter } = require("../modules/bugReportRateLimiter");

module.exports = (app) => {
    const router = asyncRoutes(app);

    router.get(
        "/api/articles/bugreport",
        ArticlesController.getBugReport
    );
    router.post(
        "/api/bugreport/send",
        bugReportLimiter,
        EmailController.validate("sendBugReport"),
        EmailController.sendBugReport
    );
};
