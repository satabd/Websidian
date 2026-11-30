'use strict';
// Express 4 does not look at what a handler returns: an async handler that throws becomes an unhandled
// rejection, and Node ends the process, so one odd request or note would take every site down. Routers (and
// the app) made safe here pass such an error to Express's error handler instead, like a synchronous one.

const METHODS = ['use', 'all', 'get', 'head', 'post', 'put', 'patch', 'delete', 'options', 'param'];

function wrap(fn) {
  if (Array.isArray(fn)) return fn.map(wrap);
  // Not a handler, an error handler (4 arguments), or a router or app (it has its own stack).
  if (typeof fn !== 'function' || fn.length > 3 || fn.stack || fn.handle) return fn;
  return function (req, res, next) {
    const out = fn.call(this, req, res, next);
    if (out && typeof out.catch === 'function') out.catch(next);
    return out;
  };
}

function asyncSafe(router) {
  for (const m of METHODS) {
    const add = router[m];
    if (typeof add !== 'function' || m === 'param') continue;
    router[m] = function (...args) { return add.apply(this, args.map(wrap)); };
  }
  return router;
}

module.exports = { asyncSafe };
