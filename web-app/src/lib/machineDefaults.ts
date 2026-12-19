import os from 'os';
import path from 'path';

/**
 * Defaults that depend on WHICH MACHINE and WHICH ACCOUNT this is running as.
 *
 * The browser cannot work these out — it has no home directory — so they are
 * computed here and served on /api/runtime-flags, which already carries this
 * exact third kind of value (see the note there about aiStudioReady: "not an
 * env var but a property of the MACHINE").
 *
 * Why this file exists at all: until 2026-12-19 the VRChat screenshot folder
 * was the literal string `C:\Users\user\Pictures\VRChat` in FOUR places. That
 * is correct on exactly one account — this house's. Every other install was
 * shown, as its starting value, a folder belonging to somebody else; a new
 * user would have to notice that `user` was not their name. ふわふわ found it
 * on the 180W machine, where the account is not `user`.
 *
 * Kept as a pure function of `home` so the wrong-account case can be tested
 * from a machine where it cannot happen.
 */
export function defaultVrchatPath(home: string): string {
  return path.join(home, 'Pictures', 'VRChat');
}

/** The same, resolved for the account this server process is running as. */
export function machineDefaults(): { vrchatPath: string } {
  return { vrchatPath: defaultVrchatPath(os.homedir()) };
}
