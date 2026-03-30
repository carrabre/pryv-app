import React from 'react';
import renderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';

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

  it('loads legacy stored settings and strips requireApproval during migration', async () => {
    storage.getItem.mockResolvedValueOnce(
      JSON.stringify({
        skipAll: false,
        entities: ['EMAIL_ADDRESS', 'PERSON'],
        requireApproval: true,
      })
    );

    let latest:
      | ReturnType<typeof usePiiSettings>
      | null = null;

    function Harness() {
      latest = usePiiSettings('user-123');
      return null;
    }

    await act(async () => {
      renderer.create(<Harness />);
    });

    expect(latest).not.toBeNull();
    expect((latest as unknown as ReturnType<typeof usePiiSettings>).settings).toEqual({
      skipAll: false,
      entities: ['EMAIL_ADDRESS', 'PERSON'],
    });
    expect(storage.setItem).toHaveBeenCalledWith(
      '@pii_settings:user-123',
      JSON.stringify({
        skipAll: false,
        entities: ['EMAIL_ADDRESS', 'PERSON'],
      })
    );
  });
});
