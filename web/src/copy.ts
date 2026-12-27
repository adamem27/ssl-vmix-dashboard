/**
 * Puts text in the clipboard; rejects when the browser does not allow it, so nobody is told "Copied" for nothing.
 * Browsers give navigator.clipboard only to https and localhost pages. The dashboard is mostly opened as
 * http://192.168.x.x in the studio: there the older way does it, through a selected text field.
 */
export async function copyText(text: string): Promise<void> {
  try { if (navigator.clipboard) { await navigator.clipboard.writeText(text); return; } } catch { /* refused: the older way */ }
  const had = document.activeElement as HTMLElement | null, box = document.createElement('textarea');
  box.value = text; box.readOnly = true; box.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
  (had?.closest('dialog, [role=dialog]') ?? document.body).append(box); // inside an open dialog, or it cannot be selected
  box.select(); box.setSelectionRange(0, text.length);
  const ok = document.execCommand('copy');
  box.remove(); had?.focus?.();
  if (!ok) throw new Error('The browser did not allow copying. Select the text and copy it by hand.');
}
