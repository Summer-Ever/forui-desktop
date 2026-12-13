import * as React from "react";

import type { PageGroup } from "@/lib/page-meta";
import {
  defaultNavOrder,
  isDefaultNavOrder,
  moveEntryAt,
  readNavOrder,
  reorderEntry,
  resetNavOrder,
  writeNavOrder,
  type NavOrder,
  type NavPosition,
} from "@/lib/nav-order";

export interface NavOrderController {
  /** Effective order to render (stored customization or registry default). */
  order: NavOrder;
  /** Move the row currently at `from` to the `to` slot. */
  move: (from: NavPosition, to: NavPosition) => void;
  /** Move by entry key (used when a row is identified by `data-nav-entry`). */
  moveKey: (key: string, group: PageGroup, index: number) => void;
  /** Drop the customization and return to the registry default. */
  reset: () => void;
  /** The rendered order no longer matches the registry default. */
  isCustomized: boolean;
}

/**
 * Owns the sidebar order: loads the persisted layout once, keeps the state in
 * sync with localStorage, and exposes the moves the drag handlers need. Order
 * logic itself lives in `src/lib/nav-order.ts` (pure); this hook is only the
 * React binding.
 */
export function useNavOrder(): NavOrderController {
  const [order, setOrder] = React.useState<NavOrder>(
    () => readNavOrder() ?? defaultNavOrder(),
  );
  const orderRef = React.useRef(order);
  orderRef.current = order;

  const commit = React.useCallback((next: NavOrder) => {
    writeNavOrder(next);
    setOrder(next);
  }, []);

  const move = React.useCallback(
    (from: NavPosition, to: NavPosition) => {
      commit(moveEntryAt(orderRef.current, from, to));
    },
    [commit],
  );

  const moveKey = React.useCallback(
    (key: string, group: PageGroup, index: number) => {
      commit(reorderEntry(orderRef.current, key, group, index));
    },
    [commit],
  );

  const reset = React.useCallback(() => {
    resetNavOrder();
    setOrder(defaultNavOrder());
  }, []);

  const isCustomized = React.useMemo(
    () => !isDefaultNavOrder(order),
    [order],
  );

  return { order, move, moveKey, reset, isCustomized };
}
