// Express 4 drops the promise a handler returns, so a failure outside the
// handler's own try would be an unhandled rejection and end the process.
const wrap = (handler) => async (req, res, next) => {
  try {
    await handler(req, res, next);
  } catch (error) {
    next(error);
  }
};

function asyncRoutes(router) {
  const register = (method) => (path, ...handlers) =>
    router[method](path, ...handlers.slice(0, -1), wrap(handlers.at(-1)));
  return { get: register("get"), post: register("post") };
}

module.exports = { asyncRoutes };
