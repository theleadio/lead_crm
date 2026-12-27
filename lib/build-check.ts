// True when the live build is a different, known build from this tab's own.
export function newerBuild(mine: string, live: string): boolean {
  return Boolean(mine) && Boolean(live) && mine !== live;
}
