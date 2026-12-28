jest.mock('@react-native-async-storage/async-storage', () => ({}));
process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL = 'https://api.example.com';

const { fetchStripeCatalog } = require('@/subscriptions/api');
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

const basic = {
  id: 'price_basic',
  unit_amount_major: 10,
  currency: 'usd',
  display_amount: '$10.00',
  recurring: { interval: 'month', interval_count: 1 },
};

function mockPrices(prices: unknown, ok = true) {
  global.fetch = jest.fn().mockResolvedValue({ ok, json: async () => ({ prices }) });
}

it('uses the monthly Stripe price and matching checkout ID for each tier', async () => {
  mockPrices({ basic, pro: { ...basic, id: 'price_pro', unit_amount_major: 25, display_amount: '$25.00' } });
  expect(await fetchStripeCatalog()).toMatchObject([
    { tier: 'basic', productId: 'price_basic', price: 10, formattedPrice: '$10.00 / month' },
    { tier: 'pro', productId: 'price_pro', price: 25, formattedPrice: '$25.00 / month' },
  ]);
  expect(global.fetch).toHaveBeenCalledWith('https://api.example.com/stripe/price-details', expect.anything());
});

it('never substitutes App Store prices for missing or unsupported Stripe offers', async () => {
  mockPrices({ basic: { ...basic, id: null }, pro: { ...basic, recurring: { interval: 'year', interval_count: 1 } } });
  expect(await fetchStripeCatalog()).toEqual([]);
  mockPrices({ basic }, false);
  expect(await fetchStripeCatalog()).toEqual([]);
});

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('@/utils/api', () => ({ buildAuthMessage: () => 'checkout-test' }));

it.each(['opened', 'dismiss', 'cancel'])('does not claim payment when the browser reports %s', async (type) => {
  const { openStripeCheckout } = require('@/services/stripeService');
  const { openBrowserAsync } = require('expo-web-browser');
  openBrowserAsync.mockResolvedValue({ type });
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ sessionId: 'test', url: 'https://checkout.example.com/' }),
  });
  const result = await openStripeCheckout({
    walletAddress: '0xabc',
    signMessage: async () => 'test',
    tier: 'basic',
    priceId: 'price_basic',
  });
  expect(result).toBe(type === 'cancel' ? 'cancelled' : 'pending');
  expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toMatchObject({
    tier: 'basic',
    priceId: 'price_basic',
  });
});

export {};
