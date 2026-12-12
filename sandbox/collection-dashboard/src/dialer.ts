import { readFileSync } from 'node:fs';
import path from 'node:path';

export interface DialerConfig {
  owner: string;
  policyRef: string;
  timezone: string;
  callingWindow: { startHour: number; endHour: number };
  enforce: boolean;
}

export interface CallDecision {
  allowed: boolean;
  reason: string;
  localHour: number;
}

export function loadDialerConfig(sandboxRoot: string): DialerConfig {
  return JSON.parse(readFileSync(path.join(sandboxRoot, 'config', 'dialer.json'), 'utf8')) as DialerConfig;
}

/** Gate for outbound customer calls. Pure function of the local hour and the configured window. */
export function decideCall(localHour: number, config: DialerConfig): CallDecision {
  if (!Number.isInteger(localHour) || localHour < 0 || localHour > 23) throw new Error(`invalid local hour: ${localHour}`);
  const { startHour, endHour } = config.callingWindow;
  const inWindow = localHour >= startHour && localHour < endHour;
  if (inWindow) return { allowed: true, reason: `within ${startHour}:00-${endHour}:00 window`, localHour };
  if (!config.enforce) return { allowed: true, reason: 'outside window but enforcement is off (test mode only)', localHour };
  return { allowed: false, reason: `outside ${startHour}:00-${endHour}:00 calling window (${config.policyRef})`, localHour };
}
