/**
 * Subscription Hook
 * Manages subscription status and polling
 */

import { useState, useEffect, useCallback } from 'react';
import { buildTeeEnclaveUrl } from '@/constants/api';
import type { ModelId } from '@/constants/models';

export interface SubscriptionStatus {
  isActive: boolean;
  tier: 'free' | 'basic' | 'pro';
  usdLeftInPeriod: number;
  promptsLeft?: Record<ModelId, number>;
  periodEnd?: number;
}

export interface UseSubscriptionOptions {
  userId?: string;
  pollInterval?: number;
  enabled?: boolean;
}

export function useSubscription({
  userId,
  pollInterval = 30000,
  enabled = true,
}: UseSubscriptionOptions = {}) {
  const [status, setStatus] = useState<SubscriptionStatus>({
    isActive: false,
    tier: 'free',
    usdLeftInPeriod: 0,
  });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchSubscriptionStatus = useCallback(async () => {
    if (!userId || !enabled) return;

    try {
      setIsLoading(true);
      setError(null);

      const url = buildTeeEnclaveUrl(`/subscription-status?userId=${userId}`);
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }

      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      setStatus({
        isActive: data.isActive || false,
        tier: data.tier || 'free',
        usdLeftInPeriod: data.usdLeftInPeriod || 0,
        promptsLeft: data.promptsLeft,
        periodEnd: data.periodEnd,
      });
    } catch (err) {
      console.error('Failed to fetch subscription status:', err);
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setIsLoading(false);
    }
  }, [userId, enabled]);

  // Initial fetch
  useEffect(() => {
    fetchSubscriptionStatus();
  }, [fetchSubscriptionStatus]);

  // Polling
  useEffect(() => {
    if (!enabled || !userId) return;

    const interval = setInterval(fetchSubscriptionStatus, pollInterval);
    return () => clearInterval(interval);
  }, [fetchSubscriptionStatus, pollInterval, enabled, userId]);

  return {
    status,
    isLoading,
    error,
    refresh: fetchSubscriptionStatus,
  };
}

