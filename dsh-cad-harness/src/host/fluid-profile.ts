// Fluid install profile (F5, 2026-12-07).
//
// `dsh-cad-setup --fluid=...` records the user's explicit choice in
// `$DSH_HOME/cad/fluid.json`: which solver backends are allowed, and — for a
// heavy optional backend — the size/license the user consented to. The tool
// reads this file before it runs: a backend that is installed but not allowed
// is `capability-missing`, never a silent fallback.
//
// This is a *policy* file, not an installer. It does not download anything.
// `DSH_CAD_FLUID` overrides the profile for tests (the acceptance scripts use
// it to exercise xlb-test without touching the real profile).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { dshHomeDir } from './backend.ts';

export type FluidProfileId = 'off' | 'native' | 'xlb-test' | 'lettuce';

export interface FluidConsent {
  accepted: boolean;
  at?: string;
  sizeMB?: number;
  license?: string;
}

export interface FluidProfile {
  profile: FluidProfileId;
  allowed: string[];
  consent: Record<string, FluidConsent>;
  updatedAt?: string;
  source: 'file' | 'env' | 'default';
  file: string;
  warnings: string[];
}

export const FLUID_PROFILE_DEFAULT: FluidProfileId = 'native';
export const FLUID_PROFILE_IDS: FluidProfileId[] = ['off', 'native', 'xlb-test', 'lettuce'];

const ALLOWED_BY_PROFILE: Record<FluidProfileId, string[]> = {
  off: [],
  native: ['native'],
  'xlb-test': ['native', 'xlb'],
  lettuce: ['native', 'lettuce'],
};

export function fluidProfilePath(): string {
  return join(dshHomeDir(), 'cad', 'fluid.json');
}

function isProfileId(value: unknown): value is FluidProfileId {
  return typeof value === 'string' && (FLUID_PROFILE_IDS as string[]).includes(value);
}

function readFileProfile(file: string, warnings: string[]): Partial<FluidProfile> | null {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (!isProfileId(parsed.profile)) {
      warnings.push(`fluid profile "${String(parsed.profile)}" is not recognised; using native`);
      return null;
    }
    const allowed = Array.isArray(parsed.allowed)
      ? parsed.allowed.filter((v): v is string => typeof v === 'string')
      : ALLOWED_BY_PROFILE[parsed.profile];
    const consent = parsed.consent && typeof parsed.consent === 'object'
      ? parsed.consent as Record<string, FluidConsent>
      : {};
    return {
      profile: parsed.profile,
      allowed,
      consent,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
    };
  } catch {
    return null;
  }
}

/** Never throws: a broken/missing profile falls back to native with a reason. */
export function readFluidProfile(): FluidProfile {
  const file = fluidProfilePath();
  const warnings: string[] = [];
  const env = process.env.DSH_CAD_FLUID?.trim();
  if (env) {
    if (isProfileId(env)) {
      return {
        profile: env,
        allowed: ALLOWED_BY_PROFILE[env],
        consent: {},
        source: 'env',
        file,
        warnings,
      };
    }
    warnings.push(`DSH_CAD_FLUID="${env}" is not a profile id; ignoring it`);
  }
  const fromFile = readFileProfile(file, warnings);
  if (fromFile?.profile) {
    return {
      profile: fromFile.profile,
      allowed: fromFile.allowed ?? ALLOWED_BY_PROFILE[fromFile.profile],
      consent: fromFile.consent ?? {},
      updatedAt: fromFile.updatedAt,
      source: 'file',
      file,
      warnings,
    };
  }
  return {
    profile: FLUID_PROFILE_DEFAULT,
    allowed: ALLOWED_BY_PROFILE[FLUID_PROFILE_DEFAULT],
    consent: {},
    source: 'default',
    file,
    warnings,
  };
}
