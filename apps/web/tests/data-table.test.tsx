import { useMemo, useState } from "react";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DataTable,
  DataTableBulkBar,
  DataTableEmptyState,
  DataTablePageSizeSelect,
  DataTablePagination,
  DataTableRowActions,
  DataTableToolbar,
  createExpandColumn,
  createSelectionColumn,
  parsePageSizeParam,
  resolveQueryLimit,
  useEntitySelection,
  useTablePageSize,
} from "@/components/data-table";
import { parseVerticalClipboard } from "@/components/bulk-edit";
import { NAV_GROUPS, PRIMARY_NAV_ITEMS } from "@/components/layout/navigation";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { ToastProvider, useToast } from "@/components/openbase/toast-provider";
import { createTestWrapper } from "./test-utils";

interface DemoEntity {
  readonly id: string;
  readonly name: string;
}

const columnHelper = createColumnHelper<DemoEntity>();

function SelectableDemoTable({
  initialRows,
  initialFiltersKey = "all",
}: {
  readonly initialRows: readonly DemoEntity[];
  readonly initialFiltersKey?: string;
}) {
  const [rows, setRows] = useState<readonly DemoEntity[]>(initialRows);
  const [filtersKey, setFiltersKey] = useState(initialFiltersKey);
  const selection = useEntitySelection(filtersKey);

  const columns = useMemo(
    () => [
      createSelectionColumn<DemoEntity>({
        selectAllAriaLabel: "Select all loaded rows",
        getRowAriaLabel: (row) => `Select ${row.name}`,
      }),
      columnHelper.accessor("name", {
        header: "Name",
        cell: ({ getValue }) => getValue(),
      }),
    ],
    [],
  );

  const data = useMemo(() => [...rows], [rows]);

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns,
    state: {
      rowSelection: selection.rowSelection,
    },
    getRowId: (row) => row.id,
    enableRowSelection: true,
    onRowSelectionChange: selection.onRowSelectionChange,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div>
      <button
        type="button"
        onClick={() =>
          setRows((prev) => [...prev, { id: "ent-3", name: "Third Entity" }])
        }
      >
        Append page
      </button>
      <button type="button" onClick={() => setFiltersKey("status:active")}>
        Change filter
      </button>
      <DataTable
        table={table}
        caption="Demo entities"
        captionId="demo-caption"
      />
      <DataTableBulkBar
        selectedCount={selection.selectedCount}
        loadedCount={rows.length}
        onClearSelection={selection.clearSelection}
      />
    </div>
  );
}

function ToastTriggerDemo() {
  const toast = useToast();
  return (
    <div>
      <button
        type="button"
        onClick={() => toast.success("Saved changes", "2 variants updated.")}
      >
        Trigger success
      </button>
      <button
        type="button"
        onClick={() => toast.error("Sync failed", "Upstream 503.")}
      >
        Trigger error
      </button>
    </div>
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useEntitySelection", () => {
  it("preserves selection under the same filtersKey and clears when filtersKey changes", () => {
    const { result, rerender } = renderHook(
      ({ filtersKey }) => useEntitySelection(filtersKey),
      { initialProps: { filtersKey: "filter-a" } },
    );

    act(() => {
      result.current.onRowSelectionChange({ "id-1": true, "id-2": true });
    });

    expect(result.current.selectedIds).toEqual(["id-1", "id-2"]);
    expect(result.current.selectedCount).toBe(2);

    rerender({ filtersKey: "filter-a" });
    expect(result.current.selectedIds).toEqual(["id-1", "id-2"]);

    rerender({ filtersKey: "filter-b" });
    expect(result.current.selectedIds).toEqual([]);
    expect(result.current.selectedCount).toBe(0);
  });
});

describe("DataTable selection and DataTableBulkBar", () => {
  it("selects by entity UUID, preserves across appended pages, shows explicit loaded count, and clears on filter change", () => {
    const wrapper = createTestWrapper({ locale: "en" });
    render(
      <SelectableDemoTable
        initialRows={[
          { id: "ent-1", name: "First Entity" },
          { id: "ent-2", name: "Second Entity" },
        ]}
      />,
      { wrapper },
    );

    expect(
      screen.queryByRole("region", { name: /bulk operations/i }),
    ).toBeNull();

    const firstCheckbox = screen.getByRole("checkbox", {
      name: "Select First Entity",
    });
    fireEvent.click(firstCheckbox);

    expect(screen.getByText("1 selected (of 2 loaded)")).toBeDefined();

    // Appending a second cursor page preserves selection and updates loaded count
    fireEvent.click(screen.getByRole("button", { name: "Append page" }));
    expect(screen.getByText("1 selected (of 3 loaded)")).toBeDefined();

    // Changing filter resets selection cleanly
    fireEvent.click(screen.getByRole("button", { name: "Change filter" }));
    expect(
      screen.queryByRole("region", { name: /bulk operations/i }),
    ).toBeNull();
  });

  it("renders grouped bulk operations menu and triggers callbacks", () => {
    const onArchive = vi.fn();
    const onClear = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <DataTableBulkBar
        selectedCount={2}
        loadedCount={25}
        onClearSelection={onClear}
        operationGroups={[
          {
            id: "catalog",
            label: "Catalog",
            items: [
              {
                id: "archive",
                label: "Archive selected",
                variant: "destructive",
                onSelect: onArchive,
              },
              {
                id: "hidden-item",
                label: "Should not appear",
                hidden: true,
                onSelect: vi.fn(),
              },
              {
                id: "disabled-item",
                label: "Sync stock",
                disabled: true,
                disabledReason: "No linked offers selected",
                onSelect: vi.fn(),
              },
            ],
          },
        ]}
      />,
      { wrapper },
    );

    expect(screen.getByText("2 selected (of 25 loaded)")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /operations/i }));
    expect(screen.queryByText("Should not appear")).toBeNull();
    expect(screen.getByText("No linked offers selected")).toBeDefined();

    fireEvent.click(screen.getByText("Archive selected"));
    expect(onArchive).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /clear selection/i }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

describe("DataTableRowActions", () => {
  it("renders grouped row actions with links, callbacks, and disabled reasons", () => {
    const onAdjust = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <DataTableRowActions
        ariaLabel="Operations for SKU-1"
        groups={[
          {
            id: "primary",
            items: [
              { id: "adjust", label: "Adjust stock", onSelect: onAdjust },
              {
                id: "open-product",
                label: "View product",
                href: "/products?productId=p-1",
              },
            ],
          },
          {
            id: "danger",
            items: [
              {
                id: "unlink",
                label: "Unlink offer",
                variant: "destructive",
                disabled: true,
                disabledReason: "Offer is not linked",
                onSelect: vi.fn(),
              },
            ],
          },
        ]}
      />,
      { wrapper },
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Operations for SKU-1" }),
    );
    expect(screen.getByText("Offer is not linked")).toBeDefined();
    expect(
      screen
        .getByRole("menuitem", { name: "View product" })
        .getAttribute("href"),
    ).toBe("/products?productId=p-1");

    fireEvent.click(screen.getByText("Adjust stock"));
    expect(onAdjust).toHaveBeenCalledTimes(1);
  });

  it("renders inline ghost icon actions, omits empty overflow menu, and supports disabledReason tooltips", () => {
    const onDisabledClick = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    const { rerender } = render(
      <DataTableRowActions
        ariaLabel="Operations for ITEM-1"
        primaryAction={{
          id: "edit",
          label: "Edit",
          ariaLabel: "Edit ITEM-1",
          href: "/products/p-1",
        }}
        secondaryAction={{
          id: "sync",
          label: "Sync now",
          disabled: true,
          disabledReason: "Sync is turned off",
          onSelect: onDisabledClick,
        }}
        groups={[]}
      />,
      { wrapper },
    );

    expect(
      screen.queryByRole("button", { name: "Operations for ITEM-1" }),
    ).toBeNull();

    const editLink = screen.getByRole("link", { name: "Edit ITEM-1" });
    expect(editLink.className).toContain("h-8");
    expect(editLink.className).toContain("w-8");

    fireEvent.pointerEnter(editLink);
    fireEvent.mouseEnter(editLink);
    expect(screen.getByText("Edit")).toBeDefined();
    fireEvent.mouseLeave(editLink);

    const disabledBtn = screen.getByRole("button", { name: "Sync now" });
    expect(disabledBtn.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(disabledBtn);
    expect(onDisabledClick).not.toHaveBeenCalled();

    fireEvent.pointerEnter(disabledBtn);
    fireEvent.mouseEnter(disabledBtn);
    expect(screen.getByText("Sync is turned off")).toBeDefined();
    fireEvent.mouseLeave(disabledBtn);

    fireEvent.focus(disabledBtn);
    expect(screen.getByText("Sync is turned off")).toBeDefined();

    rerender(
      <DataTableRowActions
        ariaLabel="Operations for ITEM-1"
        groups={[
          {
            id: "standard",
            items: [{ id: "view", label: "View", onSelect: vi.fn() }],
          },
          {
            id: "destructive",
            items: [
              {
                id: "delete",
                label: "Delete",
                variant: "destructive",
                disabled: true,
                disabledReason: "Cannot delete linked item",
                onSelect: onDisabledClick,
              },
            ],
          },
        ]}
      />,
    );

    const overflowTrigger = screen.getByRole("button", {
      name: "Operations for ITEM-1",
    });
    fireEvent.pointerEnter(overflowTrigger);
    fireEvent.mouseEnter(overflowTrigger);
    expect(
      document.querySelector('[data-slot="tooltip-content"]')?.textContent,
    ).toBe("Operations for ITEM-1");

    fireEvent.click(overflowTrigger);
    expect(screen.getByRole("separator")).toBeDefined();
    const disabledItem = screen.getByRole("menuitem", { name: /Delete/ });
    fireEvent.pointerEnter(disabledItem);
    fireEvent.mouseEnter(disabledItem);
    expect(screen.getAllByText("Cannot delete linked item").length).toBe(2);
  });
});

describe("ConfirmActionDialog", () => {
  it("renders with alertdialog semantics and handles cancel/confirm", () => {
    const onOpenChange = vi.fn();
    const onConfirm = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <ConfirmActionDialog
        open={true}
        title="Delete item"
        description="This action cannot be undone."
        confirmLabel="Delete"
        pendingLabel="Deleting…"
        errorTitle="Delete failed"
        isPending={false}
        error={null}
        onOpenChange={onOpenChange}
        onConfirm={onConfirm}
      />,
      { wrapper },
    );

    expect(screen.getByRole("alertdialog")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("DataTableToolbar, DataTablePagination, and DataTableEmptyState", () => {
  it("debounces search input and displays active filter indicator", () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    const onClearFilters = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <DataTableToolbar
        searchValue=""
        onSearchChange={onSearch}
        searchPlaceholder="Search SKU…"
        activeFilterCount={2}
        onClearFilters={onClearFilters}
      />,
      { wrapper },
    );

    const input = screen.getByPlaceholderText("Search SKU…");
    fireEvent.change(input, { target: { value: "IPHONE" } });
    expect(onSearch).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onSearch).toHaveBeenCalledWith("IPHONE");

    expect(screen.getByText("2 active filters")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /clear filters/i }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });

  it("toggles floating filterPanel popover, keeps inline chips clickable, and closes via Done", () => {
    const onRemoveChip = vi.fn();
    const onClearFilters = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <DataTableToolbar
        searchValue=""
        onSearchChange={vi.fn()}
        filterPanelActiveCount={1}
        onClearFilters={onClearFilters}
        activeFilterChips={
          <button type="button" onClick={onRemoveChip}>
            Status: Paid
          </button>
        }
        filterPanel={<div>Filter controls inside panel</div>}
      />,
      { wrapper },
    );

    const toggle = screen.getByRole("button", { name: /filters/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("1")).toBeDefined();
    expect(screen.queryByText("Filter controls inside panel")).toBeNull();

    // Active chip is visible inline beside the Filters button
    fireEvent.click(screen.getByRole("button", { name: "Status: Paid" }));
    expect(onRemoveChip).toHaveBeenCalledTimes(1);

    // Open floating popover
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Filter controls inside panel")).toBeDefined();
    expect(screen.getByRole("button", { name: "Status: Paid" })).toBeDefined();

    // Reset all inside popover triggers onClearFilters
    fireEvent.click(screen.getByRole("button", { name: /reset all/i }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);

    // Close via Done
    fireEvent.click(screen.getByRole("button", { name: /^done$/i }));
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("renders pagination counts and Load more trigger", () => {
    const onLoadMore = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <DataTablePagination
        loadedCount={50}
        totalCount={120}
        hasNextPage={true}
        isFetchingNextPage={false}
        onLoadMore={onLoadMore}
      />,
      { wrapper },
    );

    expect(screen.getByText("Showing 50 loaded of 120 total")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /load more/i }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("switches DataTableEmptyState between filtered and initial states", () => {
    const onClear = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    const { rerender } = render(
      <DataTableEmptyState
        hasActiveFilters={true}
        initialTitle="No items"
        initialDescription="Add your first item."
        onClearFilters={onClear}
      />,
      { wrapper },
    );

    expect(screen.getByText("No matching records")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /clear filters/i }));
    expect(onClear).toHaveBeenCalledTimes(1);

    rerender(
      <DataTableEmptyState
        hasActiveFilters={false}
        initialTitle="No items"
        initialDescription="Add your first item."
      />,
    );
    expect(screen.getByText("No items")).toBeDefined();
  });
});

describe("ToastProvider and grouped navigation", () => {
  it("renders accessible notifications via useToast", () => {
    const wrapper = createTestWrapper({ locale: "en" });
    render(
      <ToastProvider>
        <ToastTriggerDemo />
      </ToastProvider>,
      { wrapper },
    );

    fireEvent.click(screen.getByRole("button", { name: "Trigger success" }));
    expect(
      screen.getByRole("heading", { name: "Saved changes" }),
    ).toBeDefined();
    expect(screen.getByText("2 variants updated.")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Trigger error" }));
    expect(screen.getAllByText("Sync failed").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("alert").textContent).toContain("Sync failed");
  });

  it("organizes primary navigation into four operational groups without inventory or warehouses", () => {
    expect(NAV_GROUPS.map((g) => g.key)).toEqual([
      "overview",
      "fulfillment",
      "catalog",
      "settings",
    ]);
    expect(PRIMARY_NAV_ITEMS.map((item) => item.href)).toEqual([
      "/",
      "/analytics",
      "/orders",
      "/packing",
      "/products",
      "/sets",
      "/deliveries",
      "/marketplace-offers",
      "/integrations",
      "/settings/users",
    ]);
  });
});

function ExpandableInteractiveDemoTable({
  onRowClickSpy,
}: {
  readonly onRowClickSpy?: (row: DemoEntity) => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const selection = useEntitySelection("expandable");
  const rows = useMemo<DemoEntity[]>(
    () => [
      { id: "ent-1", name: "First Entity" },
      { id: "ent-2", name: "Second Entity" },
    ],
    [],
  );

  const toggle = (item: DemoEntity) => {
    onRowClickSpy?.(item);
    setExpandedId((prev) => (prev === item.id ? null : item.id));
  };

  const columns = useMemo(
    () => [
      createSelectionColumn<DemoEntity>({
        selectAllAriaLabel: "Select all",
        getRowAriaLabel: (row) => `Select ${row.name}`,
      }),
      createExpandColumn<DemoEntity>({
        isRowExpanded: (row) => expandedId === row.id,
        onToggleExpand: toggle,
        getAriaLabel: (row, expanded) =>
          expanded ? `Collapse ${row.name}` : `Expand ${row.name}`,
        getControlsId: (row) => `panel-${row.id}`,
      }),
      columnHelper.accessor("name", {
        header: "Name",
        cell: ({ row }) => (
          <div>
            <span>{row.original.name}</span>
            <a href={`/items/${row.original.id}`}>Link {row.original.id}</a>
            <button type="button" onClick={() => undefined}>
              Action {row.original.id}
            </button>
          </div>
        ),
      }),
      columnHelper.display({
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: () => <button type="button">Row edit</button>,
      }),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [expandedId],
  );

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: rows,
    columns,
    state: { rowSelection: selection.rowSelection },
    getRowId: (row) => row.id,
    enableRowSelection: true,
    onRowSelectionChange: selection.onRowSelectionChange,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <DataTable
      table={table}
      caption="Expandable demo"
      captionId="expandable-demo-caption"
      getRowId={(row) => row.id}
      expandedRowId={expandedId}
      getExpandedPanelId={(rowId) => `panel-${rowId}`}
      onRowClick={toggle}
      renderExpandedRow={(row) => <div>Expanded content for {row.name}</div>}
    />
  );
}

describe("DataTable global row interaction, tight columns, and single-row focus", () => {
  it("supports whole-row expand, tight utility widths, single expanded sibling, and interactive target guard", () => {
    const spy = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });
    const { container } = render(
      <ExpandableInteractiveDemoTable onRowClickSpy={spy} />,
      { wrapper },
    );

    const headers = container.querySelectorAll("thead th");
    expect(headers[0]?.className).toContain("w-10");
    expect(headers[1]?.className).toContain("w-9");
    expect(headers[3]?.className).toContain("bg-inherit");
    expect(headers[3]?.className).toContain("text-right");

    const firstRowActionsCell = container.querySelector(
      "tbody tr:first-child td:last-child",
    );
    expect(firstRowActionsCell?.className).toContain("bg-inherit");
    expect(firstRowActionsCell?.className).toContain("text-right");
    expect(firstRowActionsCell?.className).not.toContain("bg-card");

    // Clicking interactive descendants does NOT trigger row expansion
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select First Entity" }),
    );
    fireEvent.click(screen.getByRole("link", { name: "Link ent-1" }));
    fireEvent.click(screen.getByRole("button", { name: "Action ent-1" }));
    expect(spy).not.toHaveBeenCalled();

    // Clicking active text selection suppresses row expansion
    const getSelectionSpy = vi.spyOn(window, "getSelection").mockReturnValue({
      toString: () => "First",
    } as Selection);
    fireEvent.click(screen.getByText("First Entity"));
    expect(spy).not.toHaveBeenCalled();
    getSelectionSpy.mockRestore();

    // Clicking anywhere on row text expands the row once
    fireEvent.click(screen.getByText("First Entity"));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Expanded content for First Entity")).toBeDefined();

    // Clicking the expand chevron collapses without double-firing
    const collapseBtn = screen.getByRole("button", {
      name: "Collapse First Entity",
    });
    expect(collapseBtn.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(collapseBtn);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Expanded content for First Entity")).toBeNull();

    // Expanding second row collapses first row (single expanded row per level)
    fireEvent.click(screen.getByText("First Entity"));
    expect(screen.getByText("Expanded content for First Entity")).toBeDefined();
    fireEvent.click(screen.getByText("Second Entity"));
    expect(screen.queryByText("Expanded content for First Entity")).toBeNull();
    expect(
      screen.getByText("Expanded content for Second Entity"),
    ).toBeDefined();
  });

  it("parses page-size settings, streams Show All up to cap, and parses vertical clipboard", () => {
    expect(parsePageSizeParam(null)).toBe(50);
    expect(parsePageSizeParam("250")).toBe(250);
    expect(parsePageSizeParam("all")).toBe("all");
    expect(parsePageSizeParam("999")).toBe(50);
    expect(resolveQueryLimit(50)).toBe(50);
    expect(resolveQueryLimit("all")).toBe(500);

    expect(parseVerticalClipboard("Single")).toEqual([]);
    expect(parseVerticalClipboard("Coffee A\t10\r\nCoffee B\t20\r\n")).toEqual([
      "Coffee A",
      "Coffee B",
    ]);
    expect(
      parseVerticalClipboard('"Line 1\nLine 2"\t10\n"Row ""B"""\t20\n'),
    ).toEqual(["Line 1\nLine 2", 'Row "B"']);

    const fetchNextPage = vi.fn();
    const { result, rerender } = renderHook(
      ({
        setting,
        loadedCount,
        hasNextPage,
        isFetchNextPageError,
      }: {
        setting: "all" | 50;
        loadedCount: number;
        hasNextPage: boolean;
        isFetchNextPageError: boolean;
      }) =>
        useTablePageSize({
          setting,
          filtersKey: "k1",
          hasNextPage,
          isFetchingNextPage: false,
          isFetchNextPageError,
          loadedCount,
          fetchNextPage,
          maxRows: 100,
        }),
      {
        initialProps: {
          setting: "all" as "all" | 50,
          loadedCount: 50,
          hasNextPage: true,
          isFetchNextPageError: false,
        },
      },
    );

    expect(fetchNextPage).toHaveBeenCalledTimes(1);
    expect(result.current.isLoadingAll).toBe(true);
    expect(result.current.reachedCap).toBe(false);

    // Next-page error pauses automatic fetching
    rerender({
      setting: "all",
      loadedCount: 50,
      hasNextPage: true,
      isFetchNextPageError: true,
    });
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
    expect(result.current.isLoadingAll).toBe(false);

    // Clearing error resumes, then Stop pauses, then 50 -> All clears Stop
    rerender({
      setting: "all",
      loadedCount: 50,
      hasNextPage: true,
      isFetchNextPageError: false,
    });
    expect(fetchNextPage).toHaveBeenCalledTimes(2);

    act(() => {
      result.current.stopLoadingAll();
    });
    expect(result.current.isLoadingAll).toBe(false);

    rerender({
      setting: 50,
      loadedCount: 50,
      hasNextPage: true,
      isFetchNextPageError: false,
    });
    rerender({
      setting: "all",
      loadedCount: 50,
      hasNextPage: true,
      isFetchNextPageError: false,
    });
    expect(result.current.isLoadingAll).toBe(true);
    expect(fetchNextPage).toHaveBeenCalledTimes(3);

    rerender({
      setting: "all",
      loadedCount: 100,
      hasNextPage: true,
      isFetchNextPageError: false,
    });
    expect(result.current.reachedCap).toBe(true);

    render(
      <DataTablePageSizeSelect
        value="all"
        onChange={vi.fn()}
        totalCount={482}
        loadedCount={100}
        isLoadingAll={true}
        reachedCap={true}
        onStopLoadingAll={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );
    expect(screen.getByText("All (482)")).toBeDefined();
    expect(screen.getByText("Loading 100 of 482…")).toBeDefined();
  });
});

describe("isInteractiveEventTarget with portaled row actions", () => {
  it("does not trigger onRowClick when selecting an item inside a portaled overflow menu", () => {
    const onRowClick = vi.fn();
    const onDelete = vi.fn();
    const colHelper = createColumnHelper<{ readonly id: string }>();

    function PortalTableHarness() {
      const data = useMemo(() => [{ id: "row-1" }], []);
      const columns = useMemo(
        () => [
          colHelper.accessor("id", { header: "ID" }),
          colHelper.display({
            id: "actions",
            header: "Actions",
            cell: ({ row }) => (
              <DataTableRowActions
                ariaLabel={`Operations for ${row.original.id}`}
                groups={[
                  {
                    id: "destructive",
                    items: [
                      {
                        id: "delete",
                        label: "Delete set",
                        variant: "destructive",
                        onSelect: () => onDelete(row.original.id),
                      },
                    ],
                  },
                ]}
              />
            ),
          }),
        ],
        [],
      );
      // eslint-disable-next-line react-hooks/incompatible-library
      const table = useReactTable({
        data,
        columns,
        getCoreRowModel: getCoreRowModel(),
      });
      return (
        <DataTable
          table={table}
          caption="Test"
          captionId="portal-test-caption"
          onRowClick={onRowClick}
        />
      );
    }

    render(<PortalTableHarness />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Operations for row-1" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete set" }));

    expect(onDelete).toHaveBeenCalledWith("row-1");
    expect(onRowClick).not.toHaveBeenCalled();
  });
});
