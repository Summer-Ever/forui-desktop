/**
 * 数据表格页：手写表格的完整范式。
 * 组合 DataTable / TableToolbar / TablePagination / BulkBar，演示排序、筛选、列显隐、
 * 分页、行选择与批量操作，以及加载/空/错误三态的切换方式。
 * 何时可删：若产品只有简单只读列表，删除本页与 src/components/data-table 目录即可。
 */

import * as React from "react";
import { Columns3, Download, Plus } from "lucide-react";

import { BulkBar } from "@/components/data-table/bulk-bar";
import { DataTable } from "@/components/data-table/data-table";
import { TablePagination } from "@/components/data-table/table-pagination";
import { TableToolbar } from "@/components/data-table/table-toolbar";
import type {
  DataTableColumn,
  SortState,
  TableDensity,
} from "@/components/data-table/types";
import { SectionHeader } from "@/components/section-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";

export const route = {
  path: "/data-table",
  title: "数据表格",
  icon: "Table2",
  group: "示例",
  order: 10,
  desc: "复杂表格的完整范式：排序/筛选/分页/批量操作",
  status: "keep",
  edition: "suite",
} as const;

/* ------------------------------------------------------------------ */
/* 本地 mock 数据（200 行，确定性生成，刷新不跳变）                    */
/* ------------------------------------------------------------------ */

const STATUSES = ["活跃", "暂停", "已归档"] as const;
type RowStatus = (typeof STATUSES)[number];

const DEPARTMENTS = ["研发", "设计", "运营", "财务", "市场", "客服"] as const;
const SURNAMES = [
  "王", "李", "张", "刘", "陈", "杨", "赵", "黄", "周", "吴",
  "徐", "孙", "马", "朱", "胡", "郭", "何", "林", "高", "罗",
] as const;
const GIVEN_NAMES = [
  "子涵", "雨桐", "浩然", "思远", "嘉怡", "梓轩", "若曦", "天佑",
  "欣妍", "明轩", "书瑶", "宇航", "静怡", "俊杰", "诗涵", "一诺",
] as const;

interface EmployeeRow {
  id: string;
  name: string;
  department: string;
  status: RowStatus;
  amount: number;
  /** ISO 日期（yyyy-mm-dd），展示统一走 Intl.DateTimeFormat("zh-CN")。 */
  date: string;
}

const DATE_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const AMOUNT_FORMAT = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
  maximumFractionDigits: 0,
});

function formatDate(isoDate: string): string {
  return DATE_FORMAT.format(new Date(`${isoDate}T00:00:00`));
}

function createRows(count: number): EmployeeRow[] {
  let seed = 20261212;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const baseTime = Date.UTC(2025, 0, 6);
  const rows: EmployeeRow[] = [];

  for (let index = 0; index < count; index += 1) {
    const statusRoll = random();
    const status: RowStatus =
      statusRoll > 0.72 ? "已归档" : statusRoll > 0.34 ? "暂停" : "活跃";
    const dayOffset = Math.floor(random() * 620);
    rows.push({
      id: `E-${String(index + 1).padStart(3, "0")}`,
      name:
        SURNAMES[Math.floor(random() * SURNAMES.length)] +
        GIVEN_NAMES[Math.floor(random() * GIVEN_NAMES.length)],
      department: DEPARTMENTS[Math.floor(random() * DEPARTMENTS.length)],
      status,
      amount: Math.round((2000 + random() * 48000) / 10) * 10,
      date: new Date(baseTime + dayOffset * 86_400_000)
        .toISOString()
        .slice(0, 10),
    });
  }
  return rows;
}

const STATUS_WEIGHT: Record<RowStatus, number> = {
  活跃: 0,
  暂停: 1,
  已归档: 2,
};

const COLUMNS: DataTableColumn<EmployeeRow>[] = [
  {
    key: "name",
    header: "姓名",
    width: 140,
    sortValue: (row) => row.name,
    cell: (row) => (
      <span className="flex flex-col gap-0.5">
        <span className="font-medium text-foreground">{row.name}</span>
        <span className="num text-xs text-muted-foreground">{row.id}</span>
      </span>
    ),
  },
  {
    key: "department",
    header: "部门",
    width: 110,
    sortValue: (row) => row.department,
    cell: (row) => row.department,
  },
  {
    key: "status",
    header: "状态",
    width: 110,
    sortValue: (row) => STATUS_WEIGHT[row.status],
    cell: (row) => (
      <Badge
        variant={
          row.status === "活跃"
            ? "default"
            : row.status === "暂停"
              ? "outline"
              : "secondary"
        }
      >
        {row.status}
      </Badge>
    ),
  },
  {
    key: "amount",
    header: "金额",
    width: 130,
    align: "right",
    sortValue: (row) => row.amount,
    cell: (row) => (
      <span className="num tabular-nums">{AMOUNT_FORMAT.format(row.amount)}</span>
    ),
  },
  {
    key: "date",
    header: "入职日期",
    width: 130,
    align: "right",
    sortValue: (row) => row.date,
    cell: (row) => (
      <span className="num text-muted-foreground">{formatDate(row.date)}</span>
    ),
  },
];

function compareRows(a: EmployeeRow, b: EmployeeRow, key: string): number {
  const column = COLUMNS.find((item) => item.key === key);
  if (!column?.sortValue) return 0;
  const left = column.sortValue(a);
  const right = column.sortValue(b);
  if (typeof left === "number" && typeof right === "number") {
    return left - right;
  }
  return String(left).localeCompare(String(right), "zh-CN");
}

/* ------------------------------------------------------------------ */
/* 页面                                                                */
/* ------------------------------------------------------------------ */

export default function DataTablePage() {
  const [rows, setRows] = React.useState<EmployeeRow[]>(() => createRows(200));
  const [query, setQuery] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<"all" | RowStatus>("all");
  const [sort, setSort] = React.useState<SortState | null>({
    key: "date",
    direction: "desc",
  });
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [density, setDensity] = React.useState<TableDensity>("standard");
  const [visible, setVisible] = React.useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      COLUMNS.map((column) => [column.key, column.defaultVisible !== false]),
    ),
  );
  const [columnsOpen, setColumnsOpen] = React.useState(false);
  const [view, setView] = React.useState<"ready" | "loading" | "error">("ready");
  const nextId = React.useRef(201);

  const filteredRows = React.useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter !== "all" && row.status !== statusFilter) return false;
      if (!keyword) return true;
      return (
        row.name.toLowerCase().includes(keyword) ||
        row.department.toLowerCase().includes(keyword) ||
        row.status.toLowerCase().includes(keyword) ||
        row.id.toLowerCase().includes(keyword) ||
        formatDate(row.date).includes(keyword)
      );
    });
  }, [rows, query, statusFilter]);

  const sortedRows = React.useMemo(() => {
    if (!sort) return filteredRows;
    const direction = sort.direction === "asc" ? 1 : -1;
    return [...filteredRows].sort(
      (a, b) => compareRows(a, b, sort.key) * direction,
    );
  }, [filteredRows, sort]);

  const pageCount = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageRows = sortedRows.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize,
  );

  React.useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  const visibleColumns = React.useMemo(
    () => COLUMNS.filter((column) => visible[column.key]),
    [visible],
  );

  const pageKeys = pageRows.map((row) => row.id);
  const allSelected =
    pageKeys.length > 0 && pageKeys.every((key) => selected.has(key));
  const someSelected =
    !allSelected && pageKeys.some((key) => selected.has(key));

  const toggleRow = (key: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAll = (checked: boolean) => {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const key of pageKeys) {
        if (checked) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };

  const applyStatusToSelected = (status: RowStatus) => {
    const count = selected.size;
    setRows((previous) =>
      previous.map((row) =>
        selected.has(row.id) ? { ...row, status } : row,
      ),
    );
    notify({
      title: `已更新 ${count} 条记录`,
      description: `状态统一改为「${status}」，本页仅演示本地数据。`,
    });
  };

  const handleCreate = () => {
    const index = nextId.current;
    nextId.current += 1;
    const created: EmployeeRow = {
      id: `E-${String(index).padStart(3, "0")}`,
      name:
        SURNAMES[index % SURNAMES.length] +
        GIVEN_NAMES[index % GIVEN_NAMES.length],
      department: DEPARTMENTS[index % DEPARTMENTS.length],
      status: "活跃",
      amount: 8000,
      date: new Date().toISOString().slice(0, 10),
    };
    setRows((previous) => [created, ...previous]);
    setQuery("");
    setStatusFilter("all");
    setPage(1);
    notify({
      title: "已新建一条记录",
      description: `${created.name}（${created.department}）已排到列表首位。`,
    });
  };

  const handleExport = () => {
    notify({
      title: "导出演示",
      description: `当前筛选结果共 ${sortedRows.length} 条；示例未真正生成文件。`,
    });
  };

  const resetFilters = () => {
    setQuery("");
    setStatusFilter("all");
    setPage(1);
  };

  const toggleColumn = (key: string, checked: boolean) => {
    const visibleCount = COLUMNS.filter(
      (column) => visible[column.key],
    ).length;
    if (!checked && visibleCount <= 1) {
      notify({
        title: "至少保留一列",
        description: "隐藏全部列会让表格失去意义，请先显示其他列。",
      });
      return;
    }
    setVisible((previous) => ({ ...previous, [key]: checked }));
    if (!checked && sort?.key === key) setSort(null);
  };

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="数据表格"
        subtitle="手写表格：点击表头三态排序，支持全局搜索、状态筛选、列显隐、每页 10/20/50 与批量操作。"
        trailing={
          <>
            <Button variant="outline" size="sm" onClick={handleExport}>
              <Download className="size-4" aria-hidden="true" />
              导出
            </Button>
            <Button size="sm" onClick={handleCreate}>
              <Plus className="size-4" aria-hidden="true" />
              新建记录
            </Button>
          </>
        }
      />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">状态演示：</span>
        {(
          [
            ["ready", "正常"],
            ["loading", "加载中"],
            ["error", "加载失败"],
          ] as const
        ).map(([value, label]) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={view === value ? "secondary" : "ghost"}
            className="h-7 px-2 text-xs"
            aria-pressed={view === value}
            onClick={() => setView(value)}
          >
            {label}
          </Button>
        ))}
        <span className="text-xs text-muted-foreground">
          只切换表格区域的三态，不改动数据。
        </span>
      </div>

      <div className="mt-3 overflow-hidden rounded-xl bg-card shadow-sm">
        <TableToolbar
          query={query}
          onQueryChange={(value) => {
            setQuery(value);
            setPage(1);
          }}
          placeholder="搜索姓名 / 部门 / 编号…"
          searchLabel="搜索员工"
          filters={
            <Select
              value={statusFilter}
              onValueChange={(value) => {
                setStatusFilter(value as "all" | RowStatus);
                setPage(1);
              }}
            >
              <SelectTrigger
                className="h-8 w-[128px] text-xs"
                aria-label="按状态筛选"
              >
                <SelectValue placeholder="全部状态" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部状态</SelectItem>
                {STATUSES.map((status) => (
                  <SelectItem key={status} value={status}>
                    {status}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
          actions={
            <>
              <div
                role="group"
                aria-label="行密度"
                className="flex items-center rounded-md border border-border p-0.5"
              >
                {(
                  [
                    ["compact", "紧凑"],
                    ["standard", "标准"],
                  ] as const
                ).map(([value, label]) => (
                  <Button
                    key={value}
                    type="button"
                    size="sm"
                    variant={density === value ? "secondary" : "ghost"}
                    className="h-6 rounded-sm px-2 text-xs"
                    aria-pressed={density === value}
                    onClick={() => setDensity(value)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
              <Button
                type="button"
                variant={columnsOpen ? "secondary" : "outline"}
                size="sm"
                className="h-8"
                aria-expanded={columnsOpen}
                onClick={() => setColumnsOpen((open) => !open)}
              >
                <Columns3 className="size-4" aria-hidden="true" />
                列显示
              </Button>
            </>
          }
          panel={
            columnsOpen ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="text-xs text-muted-foreground">显示列</span>
                {COLUMNS.map((column) => {
                  const isVisible = visible[column.key];
                  const visibleCount = COLUMNS.filter(
                    (item) => visible[item.key],
                  ).length;
                  return (
                    <label
                      key={column.key}
                      className="flex items-center gap-1.5 text-xs text-foreground"
                    >
                      <Checkbox
                        checked={isVisible}
                        disabled={isVisible && visibleCount <= 1}
                        onCheckedChange={(checked) =>
                          toggleColumn(column.key, checked === true)
                        }
                      />
                      {column.header}
                    </label>
                  );
                })}
                <span className="text-xs text-muted-foreground">
                  隐藏正在排序的列会自动取消排序。
                </span>
              </div>
            ) : null
          }
        />

        <BulkBar
          count={selected.size}
          onClear={() => setSelected(new Set<string>())}
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => applyStatusToSelected("活跃")}
          >
            设为活跃
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => applyStatusToSelected("已归档")}
          >
            设为已归档
          </Button>
        </BulkBar>

        <DataTable
          columns={visibleColumns}
          rows={pageRows}
          rowKey={(row) => row.id}
          sort={sort}
          onSortChange={setSort}
          density={density}
          selectable
          selectedKeys={selected}
          onToggleRow={toggleRow}
          onToggleAll={toggleAll}
          allSelected={allSelected}
          someSelected={someSelected}
          status={view}
          errorMessage="读取员工列表失败：本地演示服务返回 500。"
          onRetry={() => {
            setView("ready");
            notify({
              title: "已重新加载",
              description: "演示环境已恢复为正常数据。",
            });
          }}
          emptyTitle="没有匹配的记录"
          emptyDescription="试试清空搜索词，或把状态筛选切回「全部状态」。"
          emptyAction={
            <Button variant="outline" size="sm" onClick={resetFilters}>
              清除筛选条件
            </Button>
          }
          caption="员工列表：支持排序、筛选、分页与批量选择"
        />

        {view === "ready" && sortedRows.length > 0 ? (
          <TablePagination
            page={safePage}
            pageSize={pageSize}
            total={sortedRows.length}
            onPageChange={setPage}
            onPageSizeChange={(value) => {
              setPageSize(value);
              setPage(1);
            }}
          />
        ) : null}
      </div>

      <p
        className={cn(
          "mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground",
        )}
      >
        <span>
          共 <span className="num">{rows.length}</span> 行 mock 数据
        </span>
        <span>
          当前筛选 <span className="num">{sortedRows.length}</span> 行
        </span>
        <span>日期与金额分别由 Intl.DateTimeFormat / Intl.NumberFormat 格式化</span>
      </p>
    </div>
  );
}
