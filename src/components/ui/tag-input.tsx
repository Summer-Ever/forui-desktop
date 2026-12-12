/** 用途：标签输入（回车/逗号成标签、退格删除、去重、数量上限），用于筛选条件与关键词；何时可删：若筛选只接受单个文本或固定多选，可删。 */
import * as React from "react";
import { X } from "lucide-react";

import { cn } from "@/lib/utils";

export interface TagInputProps {
  value: readonly string[];
  onValueChange: (tags: string[]) => void;
  placeholder?: string;
  maxTags?: number;
  disabled?: boolean;
  className?: string;
  id?: string;
  "aria-label"?: string;
}

export function TagInput({
  value,
  onValueChange,
  placeholder = "输入后按回车…",
  maxTags,
  disabled = false,
  className,
  id,
  "aria-label": ariaLabel = "标签输入",
}: TagInputProps) {
  const [draft, setDraft] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);

  const atLimit = maxTags !== undefined && value.length >= maxTags;

  const commit = (raw: string) => {
    const next = raw.trim().replace(/^#+/, "").trim();
    if (!next) {
      setDraft("");
      return;
    }
    if (value.some((tag) => tag.toLowerCase() === next.toLowerCase())) {
      setDraft("");
      return;
    }
    if (atLimit) {
      setDraft("");
      return;
    }
    onValueChange([...value, next]);
    setDraft("");
  };

  const removeAt = (index: number) => {
    onValueChange(value.filter((_, current) => current !== index));
  };

  return (
    <div
      className={cn(
        "flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-md border border-input bg-transparent px-2 py-1.5 shadow-sm transition-colors focus-within:ring-1 focus-within:ring-ring",
        disabled && "cursor-not-allowed opacity-50",
        className,
      )}
      onClick={() => inputRef.current?.focus()}
      data-tag-input
    >
      {value.map((tag, index) => (
        <span
          key={`${tag}-${index}`}
          className="inline-flex max-w-full items-center gap-1 rounded-md bg-secondary px-1.5 py-0.5 text-xs font-medium text-secondary-foreground"
        >
          <span className="truncate">#{tag}</span>
          <button
            type="button"
            disabled={disabled}
            onClick={(event) => {
              event.stopPropagation();
              removeAt(index);
            }}
            aria-label={`移除标签 ${tag}`}
            className="rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        ref={inputRef}
        id={id}
        value={draft}
        disabled={disabled || atLimit}
        aria-label={ariaLabel}
        placeholder={atLimit ? `最多 ${maxTags} 个标签` : placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => commit(draft)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === ",") {
            event.preventDefault();
            commit(draft);
          } else if (event.key === "Backspace" && draft === "") {
            if (value.length > 0) {
              event.preventDefault();
              removeAt(value.length - 1);
            }
          } else if (event.key === "Escape") {
            setDraft("");
          }
        }}
        className="h-6 min-w-28 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
      />
    </div>
  );
}