import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnderlineTabBar } from "@/components/openbase/underline-tab-bar";
import { HOVER_PREFETCH_DELAY_MS, useHoverIntent } from "@/lib/prefetch";

function HoverIntentProbe({ onIntent }: { readonly onIntent?: () => void }) {
  const handlers = useHoverIntent(onIntent);
  return (
    <button
      type="button"
      onMouseEnter={handlers.onMouseEnter}
      onMouseLeave={handlers.onMouseLeave}
      onFocus={handlers.onFocus}
    >
      Target
    </button>
  );
}

describe("useHoverIntent", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.defineProperty(navigator, "connection", {
      value: undefined,
      configurable: true,
    });
  });

  it("waits HOVER_PREFETCH_DELAY_MS before calling onIntent on hover", () => {
    const onIntent = vi.fn();
    render(<HoverIntentProbe onIntent={onIntent} />);

    const button = screen.getByRole("button", { name: "Target" });
    fireEvent.mouseEnter(button);

    act(() => {
      vi.advanceTimersByTime(HOVER_PREFETCH_DELAY_MS - 1);
    });
    expect(onIntent).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onIntent).toHaveBeenCalledTimes(1);
  });

  it("cancels pending prefetch when mouse leaves before delay", () => {
    const onIntent = vi.fn();
    render(<HoverIntentProbe onIntent={onIntent} />);

    const button = screen.getByRole("button", { name: "Target" });
    fireEvent.mouseEnter(button);

    act(() => {
      vi.advanceTimersByTime(HOVER_PREFETCH_DELAY_MS / 2);
    });
    fireEvent.mouseLeave(button);

    act(() => {
      vi.advanceTimersByTime(HOVER_PREFETCH_DELAY_MS * 2);
    });
    expect(onIntent).not.toHaveBeenCalled();
  });

  it("calls onIntent immediately on focus", () => {
    const onIntent = vi.fn();
    render(<HoverIntentProbe onIntent={onIntent} />);

    const button = screen.getByRole("button", { name: "Target" });
    fireEvent.focus(button);

    expect(onIntent).toHaveBeenCalledTimes(1);
  });

  it("skips prefetch when navigator.connection.saveData is enabled", () => {
    Object.defineProperty(navigator, "connection", {
      value: { saveData: true },
      configurable: true,
    });
    const onIntent = vi.fn();
    render(<HoverIntentProbe onIntent={onIntent} />);

    const button = screen.getByRole("button", { name: "Target" });
    fireEvent.mouseEnter(button);
    act(() => {
      vi.advanceTimersByTime(HOVER_PREFETCH_DELAY_MS);
    });
    fireEvent.focus(button);

    expect(onIntent).not.toHaveBeenCalled();
  });

  it("cleans up pending hover timer on unmount", () => {
    const onIntent = vi.fn();
    const { unmount } = render(<HoverIntentProbe onIntent={onIntent} />);

    const button = screen.getByRole("button", { name: "Target" });
    fireEvent.mouseEnter(button);
    unmount();

    act(() => {
      vi.advanceTimersByTime(HOVER_PREFETCH_DELAY_MS * 2);
    });
    expect(onIntent).not.toHaveBeenCalled();
  });
});

describe("UnderlineTabBar prefetch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("prefetches inactive tabs on hover/focus and skips the active tab", () => {
    const onPrefetchActive = vi.fn();
    const onPrefetchInactive = vi.fn();

    render(
      <UnderlineTabBar
        ariaLabel="Order tabs"
        items={[
          {
            id: "unpaid",
            label: "Unpaid",
            count: 3,
            active: true,
            onSelect: vi.fn(),
            onPrefetch: onPrefetchActive,
          },
          {
            id: "all",
            label: "All",
            count: 12,
            active: false,
            onSelect: vi.fn(),
            onPrefetch: onPrefetchInactive,
          },
        ]}
      />,
    );

    const activeBtn = screen.getByRole("button", { name: /Unpaid/i });
    const inactiveBtn = screen.getByRole("button", { name: /All/i });

    fireEvent.mouseEnter(activeBtn);
    fireEvent.focus(activeBtn);
    act(() => {
      vi.advanceTimersByTime(HOVER_PREFETCH_DELAY_MS);
    });
    expect(onPrefetchActive).not.toHaveBeenCalled();

    fireEvent.mouseEnter(inactiveBtn);
    act(() => {
      vi.advanceTimersByTime(HOVER_PREFETCH_DELAY_MS);
    });
    expect(onPrefetchInactive).toHaveBeenCalledTimes(1);
  });
});
