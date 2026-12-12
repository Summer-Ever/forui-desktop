/**
 * validators：无依赖的表单校验函数，全部返回"错误文案或 null"。
 * 用途：把必填/长度/范围/正则/列表校验收敛成可组合的小函数，页面只负责取值与展示。
 * 何时可删：如果表单改用 zod/react-hook-form，可删除本文件，但保留同样文案以免体验倒退。
 */

/** 单个校验器：返回 null 表示通过，返回字符串表示错误文案。 */
export type Validator = (value: string) => string | null;

export const required =
  (message = "请填写此项"): Validator =>
  (value) =>
    value.trim() ? null : message;

export const minLength =
  (min: number, message?: string): Validator =>
  (value) =>
    value.trim().length >= min
      ? null
      : (message ?? `至少输入 ${min} 个字符`);

export const maxLength =
  (max: number, message?: string): Validator =>
  (value) =>
    value.trim().length <= max
      ? null
      : (message ?? `最多输入 ${max} 个字符`);

/** 数字范围校验；空值交给 `required` 处理，避免重复报错。 */
export const numberBetween =
  (min: number, max: number, message?: string): Validator =>
  (value) => {
    if (value.trim() === "") return null;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return "请输入数字";
    return parsed >= min && parsed <= max
      ? null
      : (message ?? `请输入 ${min}–${max} 之间的数字`);
  };

export const pattern =
  (expression: RegExp, message: string): Validator =>
  (value) =>
    value.trim() === "" || expression.test(value.trim()) ? null : message;

export const email: Validator = pattern(
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
  "请输入有效的邮箱地址",
);

export const phone: Validator = pattern(
  /^1[3-9]\d{9}$/,
  "请输入 11 位手机号",
);

/** 从左到右执行，返回第一个错误。 */
export const compose =
  (...validators: Validator[]): Validator =>
  (value) => {
    for (const validate of validators) {
      const message = validate(value);
      if (message) return message;
    }
    return null;
  };

/** 多选/标签组：至少选 N 个。 */
export const listMin =
  (min: number, message?: string) =>
  (values: readonly string[]): string | null =>
    values.length >= min ? null : (message ?? `至少选择 ${min} 项`);

/** 多选/标签组：最多选 N 个。 */
export const listMax =
  (max: number, message?: string) =>
  (values: readonly string[]): string | null =>
    values.length <= max ? null : (message ?? `最多选择 ${max} 项`);
