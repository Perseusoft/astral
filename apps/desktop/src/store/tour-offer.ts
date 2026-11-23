import { createEffect, onCleanup } from 'solid-js';
import { tourSeen, tourStore } from './tour';
import { welcomeStore } from './welcome';

/**
 * Offers the tour once, after the welcome dialog is out of the way: either when
 * it closes, or at startup when the dialog is hidden ("Don't show this at
 * startup") and the tour has not been seen (for instance a newer tour version).
 * Offered at most once per launch, with the same 450 ms beat as before so the
 * dialog's exit is over and the layout underneath has settled.
 * Must be called inside a reactive owner.
 */
export function createTourOffer(): void {
  let offeredThisLaunch = false;
  let welcomeWasOpen = welcomeStore.open;
  let first = true;
  createEffect(() => {
    const open = welcomeStore.open;
    const justClosed = welcomeWasOpen && !open;
    const hiddenAtStartup = first && !open;
    welcomeWasOpen = open;
    first = false;
    if (!(justClosed || hiddenAtStartup)) return;
    if (offeredThisLaunch || tourSeen() || tourStore.active) return;
    const id = setTimeout(() => {
      offeredThisLaunch = true;
      tourStore.start({ offered: true });
    }, 450);
    onCleanup(() => clearTimeout(id));
  });
}
