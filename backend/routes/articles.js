const EmailController = require("../controllers/email");
const { asyncRoutes } = require("../modules/asyncRoute");
const { bugReportLimiter, bugReportDailyLimiter } = require("../modules/bugReportRateLimiter");

module.exports = (app) => {
    const router = asyncRoutes(app);

    router.post(
        "/api/bugreport/send",
        bugReportLimiter,
        bugReportDailyLimiter,
        EmailController.validate("sendBugReport"),
        EmailController.sendBugReport
    );
};
