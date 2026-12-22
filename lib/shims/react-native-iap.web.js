const unavailable = async () => {
  throw new Error('Apple in-app purchases are available only in the native iOS app.');
};

const emptyListener = () => ({ remove() {} });

module.exports = {
  currentEntitlementIOS: async () => null,
  deepLinkToSubscriptions: unavailable,
  endConnection: async () => undefined,
  fetchProducts: async () => [],
  finishTransaction: unavailable,
  getAvailablePurchases: async () => [],
  getTransactionJwsIOS: async () => undefined,
  initConnection: async () => false,
  isUserCancelledError: () => false,
  latestTransactionIOS: async () => null,
  purchaseErrorListener: emptyListener,
  purchaseUpdatedListener: emptyListener,
  requestPurchase: unavailable,
};
