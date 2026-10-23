import { Logger } from '@nestjs/common';
import { Env } from './env';

// AWS-style Australian regions: Sydney and Melbourne.
const AU_REGIONS = ['ap-southeast-2', 'ap-southeast-4'];

function looksAustralian(value: string): boolean {
  const v = value.toLowerCase();
  return AU_REGIONS.some((r) => v.includes(r)) || /(^|[.-])(syd|mel|au)([.-]|$)/.test(v);
}

/** Logs a warning when the database or storage is not in an Australian region. */
export function checkDataResidency(env: Env, logger = new Logger('DataResidency')): string[] {
  const warnings: string[] = [];

  let dbHost = '';
  try {
    dbHost = new URL(env.DATABASE_URL).hostname;
  } catch {
    warnings.push('DATABASE_URL could not be parsed to check its region.');
  }
  if (dbHost && !looksAustralian(dbHost) && !['localhost', '127.0.0.1'].includes(dbHost)) {
    warnings.push(`Database host "${dbHost}" does not look like an Australian region (${AU_REGIONS.join(', ')}).`);
  }

  const storageRegion = env.STORAGE_REGION;
  const endpointHost = env.STORAGE_ENDPOINT ? safeHost(env.STORAGE_ENDPOINT) : '';
  if (!looksAustralian(storageRegion) && !(endpointHost && looksAustralian(endpointHost))) {
    warnings.push(`Storage region "${storageRegion}" is not an Australian region (${AU_REGIONS.join(', ')}).`);
  }

  for (const w of warnings) logger.warn(`${w} Australian data residency is expected.`);
  return warnings;
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
