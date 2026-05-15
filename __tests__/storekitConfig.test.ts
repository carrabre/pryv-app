import * as fs from 'fs';
import * as path from 'path';

import { TIER_TO_PRODUCT_ID } from '@/subscriptions/constants';

describe('StoreKit configuration', () => {
  const storekitPath = path.join(process.cwd(), 'ios', 'storekit.storekit');

  it('contains every Apple subscription product ID used by the app', () => {
    const storekit = JSON.parse(fs.readFileSync(storekitPath, 'utf8'));
    const configuredProductIds = new Set(
      (storekit.subscriptionGroups ?? []).flatMap((group: any) =>
        (group.subscriptions ?? []).map((subscription: any) => subscription.productID)
      )
    );

    expect(Array.from(configuredProductIds)).toEqual(
      expect.arrayContaining(Object.values(TIER_TO_PRODUCT_ID))
    );
  });

  it('is attached to both checked-in iOS schemes', () => {
    for (const schemeName of ['PryvChat', 'pryv']) {
      const schemePath = path.join(
        process.cwd(),
        'ios',
        'pryv.xcodeproj',
        'xcshareddata',
        'xcschemes',
        `${schemeName}.xcscheme`
      );
      const scheme = fs.readFileSync(schemePath, 'utf8');

      expect(scheme).toContain('<StoreKitConfigurationFileReference');
      expect(scheme).toContain('identifier = "../storekit.storekit"');
    }
  });
});
