export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res))
    .then((out) => out !== undefined && res.json(out))
    .catch(next);
