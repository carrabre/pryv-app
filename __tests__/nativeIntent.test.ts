import { redirectSystemPath } from '@/app/+native-intent';

const open = (path: string, initial = false) => redirectSystemPath({ path, initial });

describe('system links', () => {
  it.each([
    ['pryvapp://payment/success', '/chat?panel=subscription'],
    ['pryvapp://payment/success?session_id=cs_1', '/chat?panel=subscription'],
    ['pryvapp://close', '/chat?panel=subscription'],
    ['pryvapp://stripe-success', '/chat?panel=subscription'],
    ['pryvapp://manage', '/chat?panel=account'],
    ['/manage/', '/chat?panel=account'],
    ['pryvapp://chat', '/chat'],
    ['pryvapp://unknown', '/'],
    ['pryvapp://constructor', '/'],
    ['', '/'],
  ])('%s opens %s', (path, screen) => {
    expect(open(path)).toBe(screen);
    expect(open(path, true)).toBe(screen);
  });

  it('leaves the current screen alone for sign-in returns and cancelled payments', () => {
    for (const path of ['pryvapp://sso-callback?rotating_token_nonce=n', 'pryvapp://payment/cancel', 'pryvapp://stripe-cancel']) {
      expect(open(path)).toBeNull();
      expect(open(path, true)).toBe('/');
    }
  });
});
