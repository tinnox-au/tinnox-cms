/** Screen forms put Discard immediately after Save. Only Save stays when the draft clears. */
export function focusSaveOnDiscard(discard: HTMLButtonElement | null) {
  return () => {
    if (discard === null || document.activeElement !== discard) return;
    const save = discard.previousElementSibling;
    if (save instanceof HTMLButtonElement) save.focus();
  };
}
