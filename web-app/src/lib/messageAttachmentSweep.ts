/**
 * "Show / hide every attachment on THIS message" — one decision, two readers.
 *
 * Asked for by ふわふわ (2026-12-13): a single message can carry 272
 * illustrations or 102 chapters, and the attachment patterns vary by reader —
 * sometimes all 272 at once, sometimes 50 at a time across several messages.
 * The conversation-wide sweep in the composer toolbar is too coarse for the
 * second shape; the per-attachment eye is too fine for the first.
 *
 * The button (MessageBubble) and the state change (ChatArea) must agree about
 * WHICH WAY the next click points, or the icon says one thing and the click
 * does the other. So the direction is computed here, once, and both import it.
 *
 * Nothing here is new policy. `excluded` is the same flag the single eye
 * writes, and `autoHidden: false` is the same marker the single eye writes.
 *
 * ⚠ That marker used to DO something here: it told the audio-session auto-hide
 * to stop touching these attachments. That window was removed on 2026-12-14
 * (ふわふわ), so the marker now only records that a human decided — the one
 * remaining reason to hide, unreachability, was never vetoable by a click. It
 * is still written so the two eyes agree on what they leave behind.
 */

import { attachmentKind, isUndeliverable, type DeliveryContext } from './attachmentVisibility';

/**
 * Fewest attachments that earn the bulk button.
 *
 * At one attachment the per-attachment eye is already on screen, a couple of
 * pixels away, and does exactly the same thing — a second button there would
 * be a duplicate on every single-image message in the house. At two it stops
 * being a duplicate and starts being the point.
 */
export const MESSAGE_SWEEP_MIN = 2;

/** Does this message's attachment list earn the bulk button at all? */
export function messageSweepApplies(atts: unknown): boolean {
  return Array.isArray(atts) && atts.length >= MESSAGE_SWEEP_MIN;
}

/**
 * Which way the next click points: true = hide them all.
 *
 * "Any still-visible attachment → hide" matches the conversation-wide button,
 * so the two never disagree about what the eye means. Undeliverable
 * attachments are already `excluded`, so they cannot hold the direction at
 * "hide" on their own.
 */
export function messageSweepHides(atts: any[] | undefined | null): boolean {
  return Array.isArray(atts) && atts.some((a: any) => !a?.excluded);
}

/**
 * The new attachment array after one click. Returns the same array identity
 * when there is nothing to sweep, so a caller can skip the state write.
 *
 * The SHOW direction skips undeliverable attachments. The per-attachment eye
 * is disabled for those because un-hiding cannot make a path carry what it
 * does not — it would only restore the false claim that it does, until
 * applyAutoHide took it back. A bulk button must not be the back door around
 * that (same guard, same reason, as handleToggleAllAttachments).
 */
export function sweepMessageAttachments(
  atts: any[] | undefined | null,
  isPastMessage: boolean,
  ctx: DeliveryContext,
): any[] | undefined | null {
  if (!Array.isArray(atts) || atts.length === 0) return atts;
  const hide = messageSweepHides(atts);
  return atts.map((a: any) => {
    if (!hide && isUndeliverable(attachmentKind(a), isPastMessage, ctx)) return a;
    return { ...a, excluded: hide, autoHidden: false };
  });
}
