/**
 * DataTable 的类型契约。
 * 用途：给 `DataTable`、表头排序、列显隐面板提供列定义与状态类型。
 * 何时可删：若产品只需要简单列表（无排序/筛选/分页），可连同 data-table 目录一起删除。
 */

import type { ReactNode } from "react";

export type CellAlign = "left" | "center" | "right";

/** 行高密度：紧凑 = 一屏放更多行；标准 = 默认可点击区域。 */
export type TableDensity = "compact" | "standard";

/** 排序方向。空状态（未排序）用 `null` 表示，而不是第三种方向。 */
export type SortDirection = "asc" | "desc";

export interface SortState {
  /** 对应 `DataTableColumn.key`。 */
  key: string;
  direction: SortDirection;
}

export interface DataTableColumn<Row> {
  /** 稳定 id：同时用于列显隐、排序、React key，不要用表头文案。 */
  key: string;
  header: string;
  cell: (row: Row) => ReactNode;
  /** 提供后该列可排序；返回用于比较的原始值（数字或字符串）。 */
  sortValue?: (row: Row) => string | number;
  /** 列宽（px）。省略则按内容/等分自动分配。 */
  width?: number;
  align?: CellAlign;
  /** 默认是否可见，默认 true。 */
  defaultVisible?: boolean;
}
