const unavailable = () => {
  throw new Error('The Node.js tls API is unavailable in the web build.');
};

module.exports = new Proxy(unavailable, {
  get: () => unavailable,
});
