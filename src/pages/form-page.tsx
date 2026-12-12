/**
 * 表单页：字段、校验、脏状态与提交三态的完整范式。
 * 文本/数字/密码/下拉/单选/复选/开关/日期/时间/文本域/多选标签各一个；
 * 校验包含必填、长度、范围、邮箱/手机正则与用户名异步判重，错误一律内联展示。
 * 何时可删：若产品没有复杂表单，删除本页与 src/components/form 目录即可。
 */

import * as React from "react";
import {
  CircleAlert,
  CircleCheck,
  Loader2,
  RotateCcw,
} from "lucide-react";

import { Field } from "@/components/form/field";
import { PasswordInput } from "@/components/form/password-input";
import { TagInput } from "@/components/form/tag-input";
import { ValidatedInput } from "@/components/form/validated-input";
import {
  compose,
  email,
  listMax,
  listMin,
  maxLength,
  minLength,
  numberBetween,
  phone,
  required,
} from "@/components/form/validators";
import { SectionHeader } from "@/components/section-header";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";

export const route = {
  path: "/form",
  title: "表单",
  icon: "ClipboardList",
  group: "示例",
  order: 11,
  desc: "字段校验、脏状态与提交三态：错误内联、离开提示、异步判重",
  status: "keep",
  edition: "suite",
} as const;

/* ------------------------------------------------------------------ */
/* 表单模型与校验                                                      */
/* ------------------------------------------------------------------ */

const PRIORITIES = ["低", "中", "高"] as const;
const DEPARTMENTS = ["研发", "设计", "运营", "财务"] as const;
const CHANNELS = ["邮件", "短信", "站内信", "电话"] as const;
const TAGS = ["前端", "后端", "测试", "设计", "运维", "数据"] as const;

type Priority = (typeof PRIORITIES)[number];

interface FormValues {
  username: string;
  email: string;
  phone: string;
  password: string;
  age: string;
  department: string;
  priority: Priority | "";
  channels: string[];
  enabled: boolean;
  date: string;
  time: string;
  note: string;
  tags: string[];
}

function createEmptyValues(): FormValues {
  return {
    username: "",
    email: "",
    phone: "",
    password: "",
    age: "",
    department: "",
    priority: "",
    channels: [],
    enabled: true,
    date: "",
    time: "",
    note: "",
    tags: [],
  };
}

const VALIDATABLE_NAMES = [
  "username",
  "email",
  "phone",
  "password",
  "age",
  "department",
  "priority",
  "channels",
  "date",
  "time",
  "note",
  "tags",
] as const satisfies readonly (keyof FormValues)[];

/** 单字段校验：返回错误文案或 undefined。 */
function validateField(
  name: keyof FormValues,
  values: FormValues,
): string | undefined {
  switch (name) {
    case "username":
      return (
        compose(
          required("请填写用户名"),
          minLength(3, "用户名至少 3 个字符"),
          maxLength(20, "用户名最多 20 个字符"),
        )(values.username) ?? undefined
      );
    case "email":
      return compose(required("请填写邮箱"), email)(values.email) ?? undefined;
    case "phone":
      return compose(required("请填写手机号"), phone)(values.phone) ?? undefined;
    case "password":
      return (
        compose(
          required("请设置密码"),
          minLength(8, "密码至少 8 个字符"),
          maxLength(32, "密码最多 32 个字符"),
        )(values.password) ?? undefined
      );
    case "age":
      return (
        compose(
          required("请填写年龄"),
          numberBetween(18, 99, "年龄需在 18–99 之间"),
        )(values.age) ?? undefined
      );
    case "department":
      return required("请选择部门")(values.department) ?? undefined;
    case "priority":
      return values.priority === "" ? "请选择优先级" : undefined;
    case "channels":
      return listMin(1, "至少选择一种通知方式")(values.channels) ?? undefined;
    case "date":
      return required("请选择日期")(values.date) ?? undefined;
    case "time":
      return required("请选择时间")(values.time) ?? undefined;
    case "note":
      return maxLength(200, "备注不能超过 200 个字符")(values.note) ?? undefined;
    case "tags":
      return (
        listMin(1, "至少添加一个标签")(values.tags) ??
        listMax(5, "最多添加 5 个标签")(values.tags) ??
        undefined
      );
    default:
      return undefined;
  }
}

function validateAll(
  values: FormValues,
): Partial<Record<keyof FormValues, string>> {
  const errors: Partial<Record<keyof FormValues, string>> = {};
  for (const name of VALIDATABLE_NAMES) {
    const message = validateField(name, values);
    if (message) errors[name] = message;
  }
  return errors;
}

/** 数组字段先排序再比较，避免"点掉再加回"被误判成修改。 */
function serialize(values: FormValues): string {
  return JSON.stringify({
    ...values,
    channels: [...values.channels].sort(),
    tags: [...values.tags].sort(),
  });
}

type AsyncState = "idle" | "checking" | "taken";

const SUBMIT_DELAY = 900;
const CHECK_DELAY = 700;

/* ------------------------------------------------------------------ */
/* 页面                                                                */
/* ------------------------------------------------------------------ */

export default function FormPage() {
  const [values, setValues] = React.useState<FormValues>(createEmptyValues);
  const [baseline, setBaseline] = React.useState<FormValues>(createEmptyValues);
  const [errors, setErrors] = React.useState<
    Partial<Record<keyof FormValues, string>>
  >({});
  const [touched, setTouched] = React.useState<
    Partial<Record<keyof FormValues, boolean>>
  >({});
  const [attempted, setAttempted] = React.useState(false);
  const [asyncState, setAsyncState] = React.useState<AsyncState>("idle");
  const [submitting, setSubmitting] = React.useState(false);
  const [success, setSuccess] = React.useState(false);
  const [showLeaveBar, setShowLeaveBar] = React.useState(false);

  const formAreaRef = React.useRef<HTMLDivElement>(null);
  const submitTimer = React.useRef<number | null>(null);

  const dirty = serialize(values) !== serialize(baseline);
  const locked = submitting || success;

  /* 卸载时清理提交计时器 */
  React.useEffect(() => {
    return () => {
      if (submitTimer.current !== null) {
        window.clearTimeout(submitTimer.current);
        submitTimer.current = null;
      }
    };
  }, []);

  /* 用户名异步判重：输入 admin 时模拟请求，700ms 后判为已占用 */
  React.useEffect(() => {
    if (values.username.trim().toLowerCase() !== "admin") {
      setAsyncState("idle");
      return;
    }
    setAsyncState("checking");
    const timer = window.setTimeout(() => setAsyncState("taken"), CHECK_DELAY);
    return () => window.clearTimeout(timer);
  }, [values.username]);

  /* 没有修改时自动收起"未保存"提示 */
  React.useEffect(() => {
    if (!dirty) setShowLeaveBar(false);
  }, [dirty]);

  /* 有未保存修改时，刷新/关闭窗口先确认 */
  React.useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const update = <K extends keyof FormValues>(
    name: K,
    value: FormValues[K],
  ) => {
    const next: FormValues = { ...values, [name]: value };
    setValues(next);
    const message = validateField(name, next);
    setErrors((previous) => {
      const copy = { ...previous };
      if (message) copy[name] = message;
      else delete copy[name];
      return copy;
    });
  };

  const handleBlur = (name: keyof FormValues) => {
    setTouched((previous) => ({ ...previous, [name]: true }));
    const message = validateField(name, values);
    setErrors((previous) => {
      const copy = { ...previous };
      if (message) copy[name] = message;
      else delete copy[name];
      return copy;
    });
  };

  /** 只展示已触碰或提交过的字段错误，避免一进页面满屏红字。 */
  const fieldError = (name: keyof FormValues): string | undefined => {
    if (!attempted && !touched[name]) return undefined;
    return errors[name];
  };

  const usernameError =
    asyncState === "taken"
      ? "该用户名已被占用，换一个试试"
      : fieldError("username");

  const focusFirstError = (
    nextErrors: Partial<Record<keyof FormValues, string>>,
  ) => {
    const first = VALIDATABLE_NAMES.find((name) => nextErrors[name]);
    if (!first) return;
    const target =
      first === "priority"
        ? document.querySelector<HTMLElement>('input[name="priority"]')
        : first === "channels"
          ? document.getElementById("channel-邮件")
          : document.getElementById(first);
    target?.focus();
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || success) return;

    const nextErrors = validateAll(values);
    setErrors(nextErrors);
    setAttempted(true);

    if (Object.keys(nextErrors).length > 0) {
      focusFirstError(nextErrors);
      notify({
        title: "还有字段未通过校验",
        description: "错误已标在对应字段下方，修正后再提交。",
        destructive: true,
      });
      return;
    }
    if (asyncState === "checking") {
      notify({
        title: "正在检查用户名",
        description: "请等异步判重结束再提交。",
      });
      return;
    }
    if (asyncState === "taken") {
      document.getElementById("username")?.focus();
      return;
    }

    setSubmitting(true);
    submitTimer.current = window.setTimeout(() => {
      submitTimer.current = null;
      setSubmitting(false);
      setSuccess(true);
      setBaseline(values);
      setShowLeaveBar(false);
      notify({
        icon: <CircleCheck className="size-4" aria-hidden="true" />,
        title: "表单已提交",
        description: `用户 ${values.username} 的资料已保存（演示数据）。`,
      });
    }, SUBMIT_DELAY);
  };

  const resetForm = () => {
    if (submitTimer.current !== null) {
      window.clearTimeout(submitTimer.current);
      submitTimer.current = null;
    }
    setValues(createEmptyValues());
    setBaseline(createEmptyValues());
    setErrors({});
    setTouched({});
    setAttempted(false);
    setAsyncState("idle");
    setSubmitting(false);
    setSuccess(false);
    setShowLeaveBar(false);
  };

  const handleReset = () => {
    resetForm();
    notify({ title: "已重置表单", description: "所有字段恢复为空值。" });
  };

  /** 焦点离开表单区域（卡片集合）时提示未保存。 */
  const handleBlurCapture = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && formAreaRef.current?.contains(next)) return;
    if (dirty && !success) setShowLeaveBar(true);
  };

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="表单"
        subtitle="同步校验 + 异步判重：错误内联在字段下方；离开表单区域会提示未保存；提交有提交中与成功两种页内状态。"
        trailing={
          <Button
            type="submit"
            form="profile-form"
            size="sm"
            disabled={submitting || success}
          >
            {submitting ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                提交中…
              </>
            ) : success ? (
              <>
                <CircleCheck className="size-4" aria-hidden="true" />
                已提交
              </>
            ) : (
              "提交表单"
            )}
          </Button>
        }
      />

      {showLeaveBar && dirty ? (
        <div
          role="status"
          className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-secondary/60 px-4 py-3"
        >
          <CircleAlert
            className="size-4 text-muted-foreground"
            aria-hidden="true"
          />
          <p className="min-w-0 flex-1 text-sm text-foreground">
            有未保存修改
            <span className="text-muted-foreground">
              {" "}
              · 离开前可以提交，或放弃这次编辑。
            </span>
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setShowLeaveBar(false);
              document.getElementById("username")?.focus();
            }}
          >
            继续填写
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={handleReset}>
            放弃修改
          </Button>
        </div>
      ) : null}

      {success ? (
        <div
          role="status"
          className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-sm"
        >
          <CircleCheck className="size-5 text-primary" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-foreground">提交成功</p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              已保存「{values.username}」（{values.email}）的资料。字段已锁定，
              重置后可继续演示。
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={resetForm}
          >
            <RotateCcw className="size-4" aria-hidden="true" />
            重置表单
          </Button>
        </div>
      ) : null}

      <form
        id="profile-form"
        noValidate
        onSubmit={handleSubmit}
        className="mt-4 flex flex-col gap-4"
      >
        <div
          ref={formAreaRef}
          onBlurCapture={handleBlurCapture}
          className="flex flex-col gap-4"
        >
          {/* 账号信息 */}
          <section className="rounded-xl bg-card p-5 shadow-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">账号信息</h3>
              <p className="text-xs text-muted-foreground">
                用户名会触发一次模拟异步判重（输入 admin 试试）
              </p>
            </div>
            <div className="mt-4 grid gap-x-4 gap-y-3 sm:grid-cols-2">
              <Field
                id="username"
                label="用户名"
                required
                hint={
                  asyncState === "checking" ? (
                    <span role="status">正在检查用户名…</span>
                  ) : (
                    "3–20 个字符，用于登录"
                  )
                }
                error={usernameError}
              >
                <ValidatedInput
                  id="username"
                  name="username"
                  value={values.username}
                  onChange={(event) => update("username", event.target.value)}
                  onBlur={() => handleBlur("username")}
                  loading={asyncState === "checking"}
                  disabled={locked}
                  autoComplete="username"
                  placeholder="例如：zhangsan"
                />
              </Field>

              <Field
                id="password"
                label="密码"
                required
                hint="至少 8 位，可切换明文查看"
                error={fieldError("password")}
              >
                <PasswordInput
                  id="password"
                  name="password"
                  value={values.password}
                  onChange={(event) => update("password", event.target.value)}
                  onBlur={() => handleBlur("password")}
                  disabled={locked}
                  autoComplete="new-password"
                  placeholder="输入初始密码"
                  label="密码"
                />
              </Field>

              <Field
                id="email"
                label="邮箱"
                required
                hint="用于接收通知"
                error={fieldError("email")}
              >
                <ValidatedInput
                  id="email"
                  name="email"
                  type="email"
                  value={values.email}
                  onChange={(event) => update("email", event.target.value)}
                  onBlur={() => handleBlur("email")}
                  disabled={locked}
                  autoComplete="email"
                  placeholder="name@example.com"
                />
              </Field>

              <Field
                id="phone"
                label="手机号"
                required
                hint="11 位大陆手机号"
                error={fieldError("phone")}
              >
                <ValidatedInput
                  id="phone"
                  name="phone"
                  type="tel"
                  inputMode="numeric"
                  maxLength={11}
                  value={values.phone}
                  onChange={(event) => update("phone", event.target.value)}
                  onBlur={() => handleBlur("phone")}
                  disabled={locked}
                  autoComplete="tel"
                  placeholder="13800000000"
                />
              </Field>
            </div>
          </section>

          {/* 组织与偏好 */}
          <section className="rounded-xl bg-card p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-foreground">
              组织与偏好
            </h3>
            <div className="mt-4 grid gap-x-4 gap-y-3 sm:grid-cols-2">
              <Field
                id="department"
                label="部门"
                required
                hint="决定默认权限组"
                error={fieldError("department")}
              >
                <Select
                  value={values.department || undefined}
                  onValueChange={(value) => update("department", value)}
                  disabled={locked}
                >
                  <SelectTrigger
                    id="department"
                    className={cn(
                      "w-full",
                      fieldError("department") && "border-destructive",
                    )}
                    aria-invalid={
                      Boolean(fieldError("department")) || undefined
                    }
                    aria-describedby={
                      fieldError("department")
                        ? "department-error"
                        : undefined
                    }
                  >
                    <SelectValue placeholder="请选择部门" />
                  </SelectTrigger>
                  <SelectContent>
                    {DEPARTMENTS.map((department) => (
                      <SelectItem key={department} value={department}>
                        {department}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field
                id="priority"
                label="优先级"
                required
                group
                hint="影响审批顺序"
                error={fieldError("priority")}
              >
                <div
                  role="radiogroup"
                  aria-labelledby="priority-label"
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1.5"
                >
                  {PRIORITIES.map((priority) => (
                    <label
                      key={priority}
                      className="flex cursor-pointer items-center gap-1.5 text-sm text-foreground"
                    >
                      <input
                        type="radio"
                        name="priority"
                        value={priority}
                        checked={values.priority === priority}
                        disabled={locked}
                        onChange={() => update("priority", priority)}
                        className="size-4 accent-primary"
                      />
                      {priority}
                    </label>
                  ))}
                </div>
              </Field>

              <Field
                id="channels"
                label="通知方式"
                required
                group
                hint="至少一种"
                error={fieldError("channels")}
                className="sm:col-span-2"
              >
                <div
                  role="group"
                  aria-labelledby="channels-label"
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1"
                >
                  {CHANNELS.map((channel) => {
                    const id = `channel-${channel}`;
                    return (
                      <div
                        key={channel}
                        className="flex items-center gap-1.5"
                      >
                        <Checkbox
                          id={id}
                          checked={values.channels.includes(channel)}
                          disabled={locked}
                          onCheckedChange={(checked) =>
                            update(
                              "channels",
                              checked === true
                                ? [...values.channels, channel]
                                : values.channels.filter(
                                    (item) => item !== channel,
                                  ),
                            )
                          }
                        />
                        <label
                          htmlFor={id}
                          className="cursor-pointer text-sm text-foreground"
                        >
                          {channel}
                        </label>
                      </div>
                    );
                  })}
                </div>
              </Field>

              <Field
                id="enabled"
                label="账户状态"
                hint="关闭后该账号无法登录"
                className="sm:col-span-2"
              >
                <div className="flex items-center gap-2 pt-1">
                  <Switch
                    id="enabled"
                    checked={values.enabled}
                    onCheckedChange={(checked) =>
                      update("enabled", checked)
                    }
                    disabled={locked}
                  />
                  <span className="text-sm text-foreground">
                    {values.enabled ? "启用" : "已停用"}
                  </span>
                </div>
              </Field>

              <Field
                id="date"
                label="生效日期"
                required
                error={fieldError("date")}
              >
                <ValidatedInput
                  id="date"
                  name="date"
                  type="date"
                  value={values.date}
                  onChange={(event) => update("date", event.target.value)}
                  onBlur={() => handleBlur("date")}
                  disabled={locked}
                />
              </Field>

              <Field
                id="time"
                label="每日提醒时间"
                required
                error={fieldError("time")}
              >
                <ValidatedInput
                  id="time"
                  name="time"
                  type="time"
                  value={values.time}
                  onChange={(event) => update("time", event.target.value)}
                  onBlur={() => handleBlur("time")}
                  disabled={locked}
                />
              </Field>
            </div>
          </section>

          {/* 补充信息 */}
          <section className="rounded-xl bg-card p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-foreground">补充信息</h3>
            <div className="mt-4 grid gap-x-4 gap-y-3 sm:grid-cols-2">
              <Field
                id="age"
                label="年龄"
                required
                hint="用于演示数值范围"
                error={fieldError("age")}
              >
                <ValidatedInput
                  id="age"
                  name="age"
                  type="number"
                  inputMode="numeric"
                  min={18}
                  max={99}
                  value={values.age}
                  onChange={(event) => update("age", event.target.value)}
                  onBlur={() => handleBlur("age")}
                  disabled={locked}
                  placeholder="18–99"
                />
              </Field>

              <Field
                id="tags"
                label="技能标签"
                required
                hint="回车添加，最多 5 个"
                error={fieldError("tags")}
              >
                <TagInput
                  value={values.tags}
                  onChange={(tags) => update("tags", tags)}
                  suggestions={TAGS}
                  max={5}
                />
              </Field>

              <Field
                id="note"
                label="备注"
                hint={`${values.note.length}/200`}
                error={fieldError("note")}
                className="sm:col-span-2"
              >
                <Textarea
                  id="note"
                  name="note"
                  value={values.note}
                  onChange={(event) => update("note", event.target.value)}
                  onBlur={() => handleBlur("note")}
                  disabled={locked}
                  rows={3}
                  maxLength={200}
                  placeholder="补充说明，最多 200 字"
                  aria-invalid={Boolean(fieldError("note")) || undefined}
                  aria-describedby={
                    fieldError("note") ? "note-error" : undefined
                  }
                  className={cn(
                    fieldError("note") && "border-destructive",
                  )}
                />
              </Field>
            </div>
          </section>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={handleReset}>
            <RotateCcw className="size-4" aria-hidden="true" />
            重置
          </Button>
          <p className="text-xs text-muted-foreground">
            提交前会跑同步校验与用户名异步判重；所有错误都显示在字段下方，不使用弹窗。
          </p>
        </div>
      </form>
    </div>
  );
}
