import React from 'react';
import renderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { DEFAULT_PII_ENTITIES, entityCategories, entityLabels } from '@/constants/pii';
import { usePiiSettings } from '@/hooks/usePiiSettings';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
    setItem: jest.fn(),
    removeItem: jest.fn(),
  },
}));

const storage = AsyncStorage as unknown as {
  getItem: jest.Mock;
  setItem: jest.Mock;
};

describe('usePiiSettings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const load = async (stored: object) => {
    storage.getItem.mockResolvedValueOnce(JSON.stringify(stored));
    let latest!: ReturnType<typeof usePiiSettings>;
    function Harness() {
      latest = usePiiSettings('user-123');
      return null;
    }
    await act(async () => {
      renderer.create(<Harness />);
    });
    return () => latest;
  };
  const saved = () => JSON.parse(storage.setItem.mock.lastCall![1]);

  it('hides the types that are newer than the saved settings, and drops names the enclave would refuse', async () => {
    const settings = await load({ skipAll: false, entities: ['EMAIL_ADDRESS', 'PERSON', 'OLD_NAME'], requireApproval: true });
    const entities = ['EMAIL_ADDRESS', 'PERSON', 'SECRET', 'USERNAME', 'NATIONAL_ID', 'VEHICLE_PLATE', 'MAC_ADDRESS'];
    expect(settings().settings).toEqual({ skipAll: false, entities });
    expect(storage.setItem).toHaveBeenCalledWith('@pii_settings:user-123', expect.any(String));
    expect(saved()).toEqual({ skipAll: false, entities, version: 2 });
  });

  it('keeps a new type switched off once the user has switched it off', async () => {
    const settings = await load({ skipAll: false, entities: ['PERSON'] });
    await act(async () => {
      settings().toggleEntity('USERNAME');
    });
    const again = await load(saved());
    expect(again().settings.entities).toEqual(['PERSON', 'SECRET', 'NATIONAL_ID', 'VEHICLE_PLATE', 'MAC_ADDRESS']);
  });

  it('knows exactly the default types of the enclave, each with a name and a category', () => {
    // pryv-tee pii_recognizers.get_aggressive_entities(). The enclave refuses any other name (400).
    expect([...DEFAULT_PII_ENTITIES].sort()).toEqual([
      'ADDRESS', 'CREDIT_CARD', 'CREDIT_CARD_LAST4', 'CRYPTO', 'DATE', 'DATE_TIME', 'EMAIL_ADDRESS', 'IBAN_CODE', 'IP_ADDRESS', 'LOCATION',
      'MAC_ADDRESS', 'MEDICAL_LICENSE', 'NATIONAL_ID', 'NRP', 'PERSON', 'PHONE_NUMBER', 'RECEIPT_NUMBER', 'SECRET', 'UK_NHS', 'UK_NINO', 'URL',
      'USERNAME', 'US_BANK_NUMBER', 'US_DRIVER_LICENSE', 'US_EIN', 'US_ITIN', 'US_PASSPORT', 'US_SSN', 'VEHICLE_PLATE',
    ]);
    expect(Object.keys(entityLabels).sort()).toEqual([...DEFAULT_PII_ENTITIES].sort());
    expect(Object.values(entityCategories).flat().sort()).toEqual([...DEFAULT_PII_ENTITIES].sort());
  });
});
