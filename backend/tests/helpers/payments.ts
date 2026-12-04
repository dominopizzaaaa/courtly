import { afterEach, beforeEach } from 'vitest';
import { config } from '../../src/config.js';

/** Simulated checkout is off by default, so a suite that uses it opts in. */
export function useSimulatedPayments() {
  const original = config.payments.mode;
  beforeEach(() => { config.payments.mode = 'simulated'; });
  afterEach(() => { config.payments.mode = original; });
}
