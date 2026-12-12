/**
 * 页面：LegionAuto 规则编辑器 —— 对应源仓库托盘面板 RulesView + `legion rule ...` 命令行。
 * 触发器 / 独占 / 开机即执行 / note 与 rules.json 字段一一对应；
 * 动作支持 power-mode（切模式）、run（执行命令）、kbd-light（键盘灯，移植层扩展）。
 */

import {
  ArrowRight,
  Check,
  CircleCheck,
  Copy,
  ListChecks,
  Lock,
  Play,
  Plus,
  Save,
  Trash2,
  Unlock,
  Zap,
} from "lucide-react";
import * as React from "react";

import { SectionHeader } from "@/components/section-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { PageGroup, PageMeta } from "@/lib/page-meta";

import {
  ACTION_TYPE_OPTIONS,
  MODE_LABELS,
  POWER_MODE_ORDER,
  TRIGGER_OPTIONS,
  deleteLegionRule,
  describeAction,
  describeActions,
  isPowerMode,
  isTriggerId,
  ruleStats,
  runLegionRule,
  saveLegionRule,
  toggleLegionRule,
  useLegion,
  useLegionPolling,
} from "@/apps/legion";
import type { LegionAction, LegionRule, PowerMode, TriggerId } from "@/apps/legion";

const TRIGGER_ICON: Record<TriggerId, React.ReactNode> = {
  "session-lock": <Lock className="size-4" />,
  "session-unlock": <Unlock className="size-4" />,
  logon: <ArrowRight className="size-4" />,
  "ac-connect": <Zap className="size-4" />,
  "ac-disconnect": <Zap className="size-4" />,
  manual: <Play className="size-4" />,
};

function newRule(): LegionRule {
  return {
    id: "",
    name: "",
    enabled: true,
    trigger: "session-lock",
    exclusive: false,
    runOnStartup: false,
    note: "",
    actions: [{ type: "power-mode", mode: "quiet" }],
    lastHitAt: null,
  };
}

export function LegionRulesPage() {
  const { rules, loading, pending, hint, error } = useLegion();
  useLegionPolling();

  const [draft, setDraft] = React.useState<LegionRule | null>(null);
  const [confirmId, setConfirmId] = React.useState<string | null>(null);
  const [showJson, setShowJson] = React.useState(false);

  const stats = ruleStats(rules);
  const editingId = draft?.id ?? null;
  const isNewRule = draft !== null && draft.id === "";
  const validation = draft ? validateDraft(draft) : null;

  const startEdit = (rule: LegionRule) => {
    setDraft({ ...rule, actions: rule.actions.map((action) => ({ ...action })) });
    setConfirmId(null);
  };

  const patchDraft = (patch: Partial<LegionRule>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };

  const patchAction = (index: number, action: LegionAction) => {
    setDraft((current) =>
      current
        ? {
            ...current,
            actions: current.actions.map((item, at) => (at === index ? action : item)),
          }
        : current,
    );
  };

  const removeAction = (index: number) => {
    setDraft((current) =>
      current
        ? { ...current, actions: current.actions.filter((_, at) => at !== index) }
        : current,
    );
  };

  const addAction = () => {
    setDraft((current) =>
      current ? { ...current, actions: [...current.actions, { type: "power-mode", mode: "balanced" }] } : current,
    );
  };

  const submit = async () => {
    if (!draft || validation) return;
    const id =
      draft.id !== ""
        ? draft.id
        : typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `rule-${Date.now()}`;
    const saved = await saveLegionRule({
      ...draft,
      id,
      name: draft.name.trim(),
      note: draft.note.trim(),
    });
    if (saved.ok) setDraft(null);
  };

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="LegionAuto 规则"
        subtitle="每个触发条件映射到一组动作：锁屏、解锁、登录、插拔电源时自动切换性能模式或执行命令。"
        trailing={
          <>
            <Badge variant="outline" className="num">
              {stats.enabled}/{stats.total} 条启用
            </Badge>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setShowJson((v) => !v)}>
              <Copy className="size-3.5" />
              {showJson ? "收起 rules.json" : "查看 rules.json"}
            </Button>
            <Button
              size="sm"
              className="gap-1.5"
              onClick={() => {
                setDraft(newRule());
                setConfirmId(null);
              }}
            >
              <Plus className="size-3.5" />
              新建规则
            </Button>
          </>
        }
      />

      {hint ? (
        <Alert
          className="mt-4"
          variant={hint.tone === "error" ? "destructive" : hint.tone === "warn" ? "warning" : "success"}
          title={hint.text}
        />
      ) : null}

      {error ? (
        <Alert className="mt-4" variant="destructive" title="规则读取失败" description={error} />
      ) : null}

      <div className="split-grid mt-5">
        <div className="flex min-w-0 flex-col gap-4">
          {rules.length === 0 ? (
            <Card className="gap-0 p-0 shadow-sm">
              <Empty
                icon={<ListChecks className="size-5" />}
                title={loading ? "正在读取规则…" : "还没有规则"}
                description={
                  loading
                    ? "规则来自数据目录下的 rules.json"
                    : "源程序首次安装时生成空规则集；这里新建一条，锁屏时切到安静模式试试。"
                }
                action={
                  <Button size="sm" className="gap-1.5" onClick={() => setDraft(newRule())}>
                    <Plus className="size-3.5" />
                    新建规则
                  </Button>
                }
              />
            </Card>
          ) : (
            rules.map((rule) => (
              <RuleCard
                key={rule.id}
                rule={rule}
                active={editingId === rule.id && !isNewRule}
                deleting={confirmId === rule.id}
                busy={pending === `rule-toggle:${rule.id}` || pending === `rule-run:${rule.id}` || pending === `rule-delete:${rule.id}`}
                onEdit={() => startEdit(rule)}
                onToggle={() => void toggleLegionRule(rule)}
                onRun={() => void runLegionRule(rule.id)}
                onAskDelete={() => setConfirmId(rule.id)}
                onCancelDelete={() => setConfirmId(null)}
                onDelete={() => {
                  void deleteLegionRule(rule.id);
                  setConfirmId(null);
                  if (editingId === rule.id) setDraft(null);
                }}
              />
            ))
          )}

          {showJson ? (
            <Card className="gap-0 p-0 shadow-sm">
              <div className="flex flex-col p-5">
                <h3 className="font-display text-base font-semibold leading-snug text-foreground">
                  rules.json（只读预览）
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  源程序把规则存在数据目录的 rules.json；后端接线后这份内容对应真实文件。
                </p>
                <Textarea
                  readOnly
                  className="num mt-3 min-h-40 text-xs"
                  aria-label="rules.json 预览"
                  value={JSON.stringify(
                    rules.map((rule) => ({
                      id: rule.id,
                      name: rule.name,
                      trigger: rule.trigger,
                      exclusive: rule.exclusive,
                      runOnStartup: rule.runOnStartup,
                      enabled: rule.enabled,
                      note: rule.note,
                      actions: rule.actions,
                    })),
                    null,
                    2,
                  )}
                />
              </div>
            </Card>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {draft ? (
            <Card className="gap-0 p-0 shadow-sm">
              <div className="flex flex-col p-5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <h3 className="font-display min-w-0 flex-1 basis-40 text-base font-semibold leading-snug text-foreground">
                    {isNewRule ? "新建规则" : `编辑「${draft.name || "未命名"}」`}
                  </h3>
                  <Badge variant="outline">{TRIGGER_OPTIONS.find((t) => t.value === draft.trigger)?.label ?? draft.trigger}</Badge>
                </div>

                <div className="mt-4 flex flex-col gap-3">
                  <Field label="规则名称">
                    <Input
                      value={draft.name}
                      placeholder="例如：锁屏降噪"
                      onChange={(event) => patchDraft({ name: event.target.value })}
                    />
                  </Field>

                  <Field label="触发条件">
                    <Select
                      value={draft.trigger}
                      onValueChange={(value) => {
                        if (isTriggerId(value)) patchDraft({ trigger: value });
                      }}
                    >
                      <SelectTrigger aria-label="触发条件">
                        <SelectValue placeholder="选择触发器" />
                      </SelectTrigger>
                      <SelectContent>
                        {TRIGGER_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                      {TRIGGER_OPTIONS.find((t) => t.value === draft.trigger)?.hint ?? ""}
                    </span>
                  </Field>

                  <div className="flex flex-col gap-2">
                    <span className="text-xs text-muted-foreground">执行选项</span>
                    <label className="flex items-start gap-2.5">
                      <Checkbox
                        className="mt-0.5"
                        checked={draft.exclusive}
                        onCheckedChange={(checked) => patchDraft({ exclusive: checked === true })}
                      />
                      <span className="flex min-w-0 flex-col">
                        <span className="text-sm text-foreground">独占触发</span>
                        <span className="text-xs leading-relaxed text-muted-foreground">
                          命中后跳过同一事件的其它规则（对应 --exclusive）
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2.5">
                      <Checkbox
                        className="mt-0.5"
                        checked={draft.runOnStartup}
                        onCheckedChange={(checked) => patchDraft({ runOnStartup: checked === true })}
                      />
                      <span className="flex min-w-0 flex-col">
                        <span className="text-sm text-foreground">开机即执行</span>
                        <span className="text-xs leading-relaxed text-muted-foreground">
                          程序启动时立即跑一次（对应 --run-on-startup）
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2.5">
                      <Checkbox
                        className="mt-0.5"
                        checked={draft.enabled}
                        onCheckedChange={(checked) => patchDraft({ enabled: checked === true })}
                      />
                      <span className="flex min-w-0 flex-col">
                        <span className="text-sm text-foreground">启用这条规则</span>
                        <span className="text-xs leading-relaxed text-muted-foreground">
                          关闭后规则仍在列表里，但不会被触发（对应 --disabled）
                        </span>
                      </span>
                    </label>
                  </div>

                  <div className="flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                        动作（按顺序执行，共 {draft.actions.length} 条）
                      </span>
                      <Button variant="outline" size="sm" className="gap-1" onClick={addAction}>
                        <Plus className="size-3.5" />
                        加动作
                      </Button>
                    </div>
                    {draft.actions.map((action, index) => (
                      <ActionEditor
                        key={index}
                        action={action}
                        onChange={(next) => patchAction(index, next)}
                        onRemove={() => removeAction(index)}
                      />
                    ))}
                    {draft.actions.length === 0 ? (
                      <p className="text-xs leading-relaxed text-destructive">
                        至少需要一个动作，否则规则命中后什么也不做。
                      </p>
                    ) : null}
                  </div>

                  <Field label="备注">
                    <Textarea
                      className="min-h-16"
                      placeholder="给未来的自己留一句为什么这么配"
                      value={draft.note}
                      onChange={(event) => patchDraft({ note: event.target.value })}
                    />
                  </Field>

                  {validation ? (
                    <Alert variant="warning" title="还不能保存" description={validation} />
                  ) : (
                    <Alert
                      variant="info"
                      title="保存后立即生效"
                      description={`命中 ${TRIGGER_OPTIONS.find((t) => t.value === draft.trigger)?.label ?? draft.trigger} 时执行：${describeActions(draft.actions)}`}
                    />
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      className="gap-1.5"
                      disabled={validation !== null || pending === "rule-save"}
                      onClick={() => void submit()}
                    >
                      <Save className="size-3.5" />
                      保存规则
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setDraft(null)}>
                      取消
                    </Button>
                    {!isNewRule ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="gap-1.5 text-destructive"
                        disabled={pending === `rule-delete:${draft.id}`}
                        onClick={() => {
                          void deleteLegionRule(draft.id);
                          setDraft(null);
                        }}
                      >
                        <Trash2 className="size-3.5" />
                        删除
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            </Card>
          ) : (
            <Card className="gap-0 p-0 shadow-sm">
              <div className="flex flex-col p-5">
                <h3 className="font-display text-base font-semibold leading-snug text-foreground">
                  触发器速查
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  源程序由计划任务在事件发生时运行 <span className="num">legion trigger &lt;event&gt;</span>，
                  面板只是同一套规则的编辑器。
                </p>
                <div className="mt-3 flex flex-col">
                  {TRIGGER_OPTIONS.map((option) => (
                    <div
                      key={option.value}
                      className="flex items-start gap-3 border-b border-border/60 py-2 last:border-b-0"
                    >
                      <span className="mt-0.5 text-muted-foreground">
                        {TRIGGER_ICON[option.value]}
                      </span>
                      <div className="flex min-w-0 flex-col">
                        <span className="text-sm text-foreground">{option.label}</span>
                        <span className="num text-xs leading-relaxed text-muted-foreground">
                          {option.hint}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                  选中一条规则右侧会变成编辑器；也可以点「新建规则」从空白开始。
                </p>
                <div className="mt-3">
                  <Badge variant="secondary" className="gap-1">
                    <CircleCheck className="size-3" />
                    规则改动即时写回 legion_rule_save
                  </Badge>
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

interface RuleCardProps {
  rule: LegionRule;
  active: boolean;
  deleting: boolean;
  busy: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onRun: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
}

function RuleCard({
  rule,
  active,
  deleting,
  busy,
  onEdit,
  onToggle,
  onRun,
  onAskDelete,
  onCancelDelete,
  onDelete,
}: RuleCardProps) {
  const trigger = TRIGGER_OPTIONS.find((option) => option.value === rule.trigger);
  return (
    <Card className={active ? "gap-0 border border-primary/40 p-0 shadow-sm" : "gap-0 p-0 shadow-sm"}>
      <div className="flex flex-col p-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
            {TRIGGER_ICON[rule.trigger]}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
            {rule.name || "未命名规则"}
          </span>
          <Badge variant={rule.enabled ? "secondary" : "outline"}>
            {rule.enabled ? "启用" : "停用"}
          </Badge>
          <Switch
            aria-label={`${rule.name || "未命名规则"} 启用开关`}
            checked={rule.enabled}
            disabled={busy}
            onCheckedChange={onToggle}
          />
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">{trigger?.label ?? rule.trigger}</Badge>
          {rule.exclusive ? <Badge variant="outline">独占</Badge> : null}
          {rule.runOnStartup ? <Badge variant="outline">开机即执行</Badge> : null}
          {rule.lastHitAt ? (
            <Badge variant="outline" className="num">
              最近命中 {new Date(rule.lastHitAt).toLocaleTimeString("zh-CN", { hour12: false })}
            </Badge>
          ) : null}
        </div>

        <p className="num mt-2 text-xs leading-relaxed text-muted-foreground">
          {rule.actions.length > 0 ? describeActions(rule.actions) : "没有动作"}
        </p>

        {rule.note ? (
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{rule.note}</p>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" className="gap-1.5" onClick={onEdit}>
            <Check className="size-3.5" />
            {active ? "编辑中" : "编辑"}
          </Button>
          <Button variant="ghost" size="sm" className="gap-1.5" disabled={busy} onClick={onRun}>
            <Play className="size-3.5" />
            手动执行
          </Button>
          {deleting ? (
            <>
              <Button variant="destructive" size="sm" className="gap-1.5" onClick={onDelete}>
                <Trash2 className="size-3.5" />
                确认删除
              </Button>
              <Button variant="ghost" size="sm" onClick={onCancelDelete}>
                取消
              </Button>
            </>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5 text-destructive"
              disabled={busy}
              onClick={onAskDelete}
            >
              <Trash2 className="size-3.5" />
              删除
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}

interface ActionEditorProps {
  action: LegionAction;
  onChange: (action: LegionAction) => void;
  onRemove: () => void;
}

function ActionEditor({ action, onChange, onRemove }: ActionEditorProps) {
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-muted/40 p-3">
      <div className="flex items-center gap-2">
        <Select
          value={action.type}
          onValueChange={(value) => {
            if (value === "power-mode") onChange({ type: "power-mode", mode: "balanced" });
            else if (value === "run") onChange({ type: "run", command: "", args: "", wait: false });
            else if (value === "kbd-light") onChange({ type: "kbd-light", on: true });
          }}
        >
          <SelectTrigger className="h-8 w-40" aria-label="动作类型">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ACTION_TYPE_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {describeAction(action)}
        </span>
        <Button variant="ghost" size="sm" className="gap-1" onClick={onRemove}>
          <Trash2 className="size-3.5" />
          移除
        </Button>
      </div>

      {action.type === "power-mode" ? (
        <Select
          value={action.mode}
          onValueChange={(value) => {
            if (isPowerMode(value)) onChange({ type: "power-mode", mode: value });
          }}
        >
          <SelectTrigger className="h-8" aria-label="目标性能模式">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {POWER_MODE_ORDER.map((mode: PowerMode) => (
              <SelectItem key={mode} value={mode}>
                {MODE_LABELS[mode]}（{mode}）
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}

      {action.type === "run" ? (
        <div className="flex flex-col gap-2">
          <Input
            className="h-8"
            placeholder="可执行文件，例如 C:\\Windows\\System32\\cmd.exe"
            aria-label="命令"
            value={action.command}
            onChange={(event) => onChange({ ...action, command: event.target.value })}
          />
          <Input
            className="h-8"
            placeholder="参数，例如 /c start steam://rungameid/730"
            aria-label="参数"
            value={action.args}
            onChange={(event) => onChange({ ...action, args: event.target.value })}
          />
          <label className="flex items-center gap-2">
            <Checkbox
              checked={action.wait}
              onCheckedChange={(checked) => onChange({ ...action, wait: checked === true })}
            />
            <span className="text-xs text-muted-foreground">
              等待进程退出（对应 --no-wait 的反义；不勾选即后台启动）
            </span>
          </label>
          {action.command.trim() === "" ? (
            <span className="text-xs text-destructive">run 动作必须填命令，否则执行时返回 exit=127</span>
          ) : null}
        </div>
      ) : null}

      {action.type === "kbd-light" ? (
        <label className="flex items-center gap-2">
          <Checkbox
            checked={action.on}
            onCheckedChange={(checked) => onChange({ type: "kbd-light", on: checked === true })}
          />
          <span className="text-xs text-muted-foreground">
            键盘灯点亮 / 熄灭（移植层扩展：源程序靠外部 KbdLightService，后端需 legion_kbd_set）
          </span>
        </label>
      ) : null}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function validateDraft(rule: LegionRule): string | null {
  if (rule.name.trim() === "") return "规则名称不能为空。";
  if (rule.actions.length === 0) return "至少添加一个动作。";
  const brokenRun = rule.actions.find(
    (action) => action.type === "run" && action.command.trim() === "",
  );
  if (brokenRun) return "run 动作需要填写命令。";
  return null;
}

const LEGION_GROUP = "应用" as unknown as PageGroup;

export const route: PageMeta = {
  path: "/legion-rules",
  title: "LegionAuto 规则",
  icon: "ListChecks",
  group: LEGION_GROUP,
  order: 20,
  desc: "触发条件 → 目标模式/命令 的规则增删改",
  status: "core",
  edition: "suite",
};

export default function LegionRulesRoute() {
  return <LegionRulesPage />;
}

