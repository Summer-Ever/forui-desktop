/**
 * TagInput：多选标签输入（回车添加、退格删除、点选常用标签）。
 * 用途：技能/兴趣/标签这类"数量不定"的多选，比一堆复选框更省空间，且允许自由输入。
 * 何时可删：如果多选改成固定枚举的复选组，删除本文件并改用 Checkbox 组即可。
 */

import * as React from "react";
import { Plus, X } from "lucide-react";

import { cn } from "@/lib/utils";

import { useFieldControl } from "./field";

interface TagInputProps {
  value: string[];
  onChange: (next: string[]) => void;
  /** 常用标签，点击即添加（已添加的不会重复出现）。 */
  suggestions?: readonly string[];
  placeholder?: string;
  /** 最多保留多少个标签，默认 8。 */
  max?: number;
}

export function TagInput({
  value,
  onChange,
  suggestions = [],
  placeholder = "输入后回车添加",
  max = 8,
}: TagInputProps) {
  const field = useFieldControl();
  const [draft, setDraft] = React.useState("");
  const reachedMax = value.length >= max;

  const add = (raw: string) => {
    const tag = raw.trim();
    if (!tag || value.includes(tag) || reachedMax) {
      setDraft("");
      return;
    }
    onChange([...value, tag]);
    setDraft("");
  };

  const remove = (tag: string) => {
    onChange(value.filter((current) => current !== tag));
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div
        className={cn(
          "flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input bg-transparent px-2 py-1.5",
          "focus-within:ring-[3px] focus-within:ring-ring/50",
          field?.invalid && "border-destructive",
        )}
      >
        {value.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-sm bg-secondary px-1.5 py-0.5 text-xs text-secondary-foreground"
          >
            #{tag}
            <button
              type="button"
              onClick={() => remove(tag)}
              aria-label={`移除标签 ${tag}`}
              className="text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/50"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        ))}
        <input
          id={field?.id}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault();
              add(draft);
              return;
            }
            if (event.key === "Backspace" && draft === "" && value.length > 0) {
              remove(value[value.length - 1]);
            }
          }}
          onBlur={() => {
            if (draft.trim()) add(draft);
          }}
          placeholder={
            reachedMax ? `最多 ${max} 个标签，可先移除再添加` : placeholder
          }
          aria-describedby={field?.describedBy}
          aria-label="添加标签"
          className="h-6 min-w-[120px] flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/80"
        />
      </div>
      {suggestions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-xs text-muted-foreground">常用：</span>
          {suggestions
            .filter((suggestion) => !value.includes(suggestion))
            .map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => add(suggestion)}
                disabled={reachedMax}
                className={cn(
                  "inline-flex items-center gap-0.5 rounded-sm px-1.5 py-0.5 text-xs text-muted-foreground transition-colors",
                  "hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/50",
                  "disabled:pointer-events-none disabled:opacity-50",
                )}
              >
                <Plus className="size-3" aria-hidden="true" />
                {suggestion}
              </button>
            ))}
        </div>
      ) : null}
    </div>
  );
}
