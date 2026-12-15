/**
 * When and from which commit this copy of the site was built, shown in the footer so a reader
 * (or the editor) can tell at a glance whether the latest deploy actually reached the page.
 *
 * Evaluated once per build process, so every page of one build carries the same stamp.
 */
import { execFileSync } from 'node:child_process';

export interface BuildInfo {
  /** ISO-8601 instant, for `<time datetime>`. */
  iso: string;
  /** Vietnam time, e.g. `09/12/2026 10:42 (GMT+7)`. */
  label: string;
  /** Short commit hash, or null when neither CI nor git can say. */
  commit: string | null;
}

const TIME_ZONE = 'Asia/Ho_Chi_Minh';

export function formatBuildTime(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? '';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')} (GMT+7)`;
}

/** CI's commit first (GitHub Actions sets GITHUB_SHA); otherwise ask git; otherwise none. */
export function resolveCommit(env: Partial<NodeJS.ProcessEnv> = process.env, git: () => string = readGitHead): string | null {
  const fromEnv = env.GITHUB_SHA?.trim();
  if (fromEnv && /^[0-9a-f]{7,40}$/i.test(fromEnv)) return fromEnv.slice(0, 7);
  try {
    const head = git().trim();
    return /^[0-9a-f]{7,40}$/i.test(head) ? head.slice(0, 7) : null;
  } catch {
    return null;
  }
}

function readGitHead(): string {
  return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

export function createBuildInfo(now: Date = new Date(), commit: string | null = resolveCommit()): BuildInfo {
  return { iso: now.toISOString(), label: formatBuildTime(now), commit };
}

export const BUILD_INFO: BuildInfo = createBuildInfo();
