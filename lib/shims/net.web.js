const unavailable = () => {
  throw new Error('The Node.js net API is unavailable in the web build.');
};

module.exports = new Proxy(unavailable, {
  get: () => unavailable,
});
