/**
 * 状态样例页：加载中 / 空数据 / 出错 / 无权限 / 离线 五种状态的最小范式。
 * 每个样例都说明"什么时候用"，并提供可点击的重试或恢复按钮；全部为本地模拟。
 * 何时可删：当团队有了统一的状态组件库，可删除本页，把说明文档并入组件注释。
 */

import * as React from "react";
import {
  CircleAlert,
  CircleCheck,
  Inbox,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  WifiOff,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const route = {
  path: "/states",
  title: "状态样例",
  icon: "Layers",
  group: "示例",
  order: 13,
  desc: "加载/空/错误/无权限/离线的统一写法与可点恢复按钮",
  status: "keep",
  edition: "suite",
} as const;

/* ------------------------------------------------------------------ */
/* 小幅复用：定时切换 + 卡片外壳 + 忙碌行                               */
/* ------------------------------------------------------------------ */

function useTimedAction(delay = 800) {
  const [busy, setBusy] = React.useState(false);
  const timer = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  const run = React.useCallback(
    (done: () => void) => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      setBusy(true);
      timer.current = window.setTimeout(() => {
        timer.current = null;
        setBusy(false);
        done();
      }, delay);
    },
    [delay],
  );

  return { busy, run };
}

function DemoBusy({ label }: { label: string }) {
  return (
    <p
      role="status"
      className="flex items-center gap-2 text-sm text-muted-foreground"
    >
      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      {label}
    </p>
  );
}

interface DemoCardProps {
  title: string;
  tag: string;
  tip: string;
  children: React.ReactNode;
}

function DemoCard({ title, tag, tip, children }: DemoCardProps) {
  return (
    <section className="flex flex-col rounded-xl bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <Badge variant="secondary">{tag}</Badge>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
        {tip}
      </p>
      <div className="mt-3 flex flex-1 flex-col justify-center rounded-lg border border-border bg-background p-3">
        {children}
      </div>
    </section>
  );
}

const SAMPLE_ROWS = ["销售周报", "用户增长", "留存分析"];

/* ------------------------------------------------------------------ */
/* 五个样例                                                            */
/* ------------------------------------------------------------------ */

function LoadingDemo() {
  const [loading, setLoading] = React.useState(true);
  const [reloading, setReloading] = React.useState(false);
  const timer = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  const reload = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    setLoading(true);
    setReloading(true);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setReloading(false);
      setLoading(false);
    }, 900);
  };

  if (loading) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <div className="space-y-2.5">
          {["w-24", "w-full", "w-4/5", "w-2/3"].map((width) => (
            <div
              key={width}
              className={cn("h-3 animate-pulse rounded bg-muted", width)}
            />
          ))}
        </div>
        <p className="text-xs text-muted-foreground">正在加载首屏数据…</p>
        <div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setLoading(false)}
            disabled={reloading}
          >
            {reloading ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : null}
            完成加载
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <ul className="divide-y divide-border rounded-md border border-border">
        {SAMPLE_ROWS.map((row, index) => (
          <li
            key={row}
            className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-sm"
          >
            <span className="text-foreground">{row}</span>
            <span className="num text-xs text-muted-foreground">
              {120 + index * 36}
            </span>
          </li>
        ))}
      </ul>
      <div>
        <Button size="sm" variant="outline" onClick={reload}>
          <RefreshCw className="size-4" aria-hidden="true" />
          重新加载
        </Button>
      </div>
    </div>
  );
}

function EmptyDemo() {
  const { busy, run } = useTimedAction(700);
  const [hasData, setHasData] = React.useState(false);

  if (hasData) {
    return (
      <div className="flex flex-col gap-2">
        <ul className="divide-y divide-border rounded-md border border-border">
          <li className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-sm">
            <span className="text-foreground">示例记录 1</span>
            <Badge variant="outline">已创建</Badge>
          </li>
        </ul>
        <div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setHasData(false)}
          >
            恢复空态
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-2 py-2 text-center">
      <Inbox className="size-5 text-muted-foreground" aria-hidden="true" />
      <p className="text-sm font-medium text-foreground">还没有任何记录</p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        创建第一条数据后，这里会显示列表和统计。
      </p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => run(() => setHasData(true))}
        disabled={busy}
      >
        {busy ? (
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <Plus className="size-4" aria-hidden="true" />
        )}
        创建第一条记录
      </Button>
    </div>
  );
}

function ErrorDemo() {
  const { busy, run } = useTimedAction(900);
  const [recovered, setRecovered] = React.useState(false);

  if (busy) {
    return <DemoBusy label="正在重试，等待本地模拟接口…" />;
  }

  if (recovered) {
    return (
      <div className="flex flex-col gap-2">
        <p className="flex items-center gap-2 text-sm text-foreground">
          <CircleCheck className="size-4 text-primary" aria-hidden="true" />
          请求成功（200），数据已恢复
        </p>
        <div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setRecovered(false)}
          >
            再次触发错误
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3"
    >
      <p className="flex items-center gap-2 text-sm font-medium text-foreground">
        <CircleAlert className="size-4 text-destructive" aria-hidden="true" />
        读取项目详情失败（500）
      </p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        本地模拟服务返回了 500；错误留在本区域内，页面其他部分仍可操作。
      </p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => run(() => setRecovered(true))}
      >
        <RefreshCw className="size-4" aria-hidden="true" />
        重试
      </Button>
    </div>
  );
}

function PermissionDemo() {
  const { busy, run } = useTimedAction(800);
  const [granted, setGranted] = React.useState(false);

  if (busy) {
    return <DemoBusy label="正在提交权限申请…" />;
  }

  if (granted) {
    return (
      <div className="flex flex-col gap-2">
        <p className="flex items-center gap-2 text-sm text-foreground">
          <CircleCheck className="size-4 text-primary" aria-hidden="true" />
          已获得只读权限
        </p>
        <div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setGranted(false)}
          >
            撤销权限
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <p className="flex items-center gap-2 text-sm font-medium text-foreground">
        <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
        没有访问权限
      </p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        该资源需要「管理员」角色，当前账号只有只读权限。可以申请临时授权。
      </p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => run(() => setGranted(true))}
      >
        申请权限
      </Button>
    </div>
  );
}

function OfflineDemo() {
  const { busy, run } = useTimedAction(700);
  const [online, setOnline] = React.useState(false);

  if (busy) {
    return <DemoBusy label="正在重新连接…" />;
  }

  if (online) {
    return (
      <div className="flex flex-col gap-2">
        <p className="flex items-center gap-2 text-sm text-foreground">
          <CircleCheck className="size-4 text-primary" aria-hidden="true" />
          连接已恢复，正在同步缓存
        </p>
        <div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setOnline(false)}
          >
            断开网络
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <p className="flex items-center gap-2 text-sm font-medium text-foreground">
        <WifiOff className="size-4 text-muted-foreground" aria-hidden="true" />
        网络已断开
      </p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        本机处于离线状态，界面继续展示最近一次缓存的数据；写操作应禁用。
      </p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => run(() => setOnline(true))}
      >
        <RefreshCw className="size-4" aria-hidden="true" />
        重新连接
      </Button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 页面                                                                */
/* ------------------------------------------------------------------ */

export default function StatesPage() {
  const [nonce, setNonce] = React.useState(0);

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="状态样例"
        subtitle="五种界面状态的最小可用写法：每种都说明什么时候用，并带真正可点的恢复按钮；全部为本地模拟。"
        trailing={
          <Button
            size="sm"
            variant="outline"
            onClick={() => setNonce((value) => value + 1)}
          >
            <RotateCcw className="size-4" aria-hidden="true" />
            重置全部示例
          </Button>
        }
      />

      <div
        key={nonce}
        className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3"
      >
        <DemoCard
          title="加载中"
          tag="加载态"
          tip="什么时候用：首屏或切换筛选后数据未就绪时，用骨架屏占位保持布局稳定；超过 300ms 再显示，避免闪烁。"
        >
          <LoadingDemo />
        </DemoCard>

        <DemoCard
          title="空数据"
          tag="空态"
          tip="什么时候用：请求成功但结果为空。说明为什么为空，并给出下一步动作，不要只显示「暂无数据」。"
        >
          <EmptyDemo />
        </DemoCard>

        <DemoCard
          title="出错"
          tag="错误态"
          tip="什么时候用：请求失败且可重试时。把错误限制在局部区域，保留页面其他操作，并给出重试入口。"
        >
          <ErrorDemo />
        </DemoCard>

        <DemoCard
          title="无权限"
          tag="权限态"
          tip="什么时候用：用户没有访问权限时。明确说明需要的角色与申请路径，不要伪装成空数据或网络错误。"
        >
          <PermissionDemo />
        </DemoCard>

        <DemoCard
          title="离线"
          tag="离线态"
          tip="什么时候用：本机离线或后端不可达时。提示离线并允许重新连接，缓存数据可以继续展示。"
        >
          <OfflineDemo />
        </DemoCard>
      </div>

      <p className="mt-4 text-xs text-muted-foreground">
        所有恢复按钮都是本地模拟（setTimeout），不发起网络请求；计时器在卸载时清理。
      </p>
    </div>
  );
}
