import { parseEnvironment, parseTelemetryConfig, type RawTelemetryConfig, type TelemetryConfig, type TelemetryEnvironment } from '../../../src/lib/telemetry/config';

/** The bundle identifier of the production app. Preview builds (`.preview`) report the same app as `staging`, so a
 * tester's device never inflates the production numbers. tests/unit/mobile-telemetry-config.test.ts keeps this equal to
 * the application id in app.config.ts. */
export const NATIVE_TELEMETRY_APP = 'io.github.streamentry.kinhtangpali';

/** Metro inlines `process.env.EXPO_PUBLIC_*` only for literal member accesses, so telemetry.ts reads each variable
 * explicitly and hands them here. Absent or invalid values make telemetry a silent no-op. */
export function nativeTelemetryConfig(raw: RawTelemetryConfig): TelemetryConfig | null {
  return parseTelemetryConfig(raw);
}

export function nativeTelemetryEnvironment(input: { dev: boolean; variant: string | undefined; override: string | undefined }): TelemetryEnvironment {
  const derived: TelemetryEnvironment = input.dev ? 'development' : input.variant === 'preview' ? 'staging' : 'production';
  return parseEnvironment(input.override, derived);
}
