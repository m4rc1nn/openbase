import type { MouseEvent } from "react";

const INTERACTIVE_SELECTOR = [
  "a",
  "button",
  "input",
  "select",
  "textarea",
  "label",
  '[role="checkbox"]',
  '[role="button"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="switch"]',
  '[contenteditable="true"]',
  '[data-row-interactive="true"]',
].join(", ");

/**
 * Determines whether a click inside a DataTable row targeted an interactive
 * descendant or occurred while the user selected text, so row-level expand/open
 * handlers never hijack checkboxes, buttons, links, inputs, menus, or text copy.
 */
export function isInteractiveEventTarget(
  event: Pick<
    MouseEvent<HTMLElement>,
    "defaultPrevented" | "target" | "currentTarget"
  >,
): boolean {
  if (event.defaultPrevented) {
    return true;
  }

  if (typeof window !== "undefined") {
    const selectedText = window.getSelection()?.toString().trim() ?? "";
    if (selectedText.length > 0) {
      return true;
    }
  }

  const target = event.target;
  if (!(target instanceof Element)) {
    return false;
  }

  const interactiveAncestor = target.closest(INTERACTIVE_SELECTOR);
  if (!interactiveAncestor) {
    return false;
  }

  // Only suppress if the interactive element lives inside the row itself,
  // not the row element or an ancestor outside the row.
  return (
    interactiveAncestor !== event.currentTarget &&
    event.currentTarget.contains(interactiveAncestor)
  );
}
