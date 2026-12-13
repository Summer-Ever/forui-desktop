/**
 * 素材库「当前项目」选择的持久化与跨页跳转约定。
 *
 * 素材库主页和项目页是两个 hash 路由；子页以浮层形式叠在主页上，主页组件
 * 不会被卸载（见 `src/components/page-outlet.tsx`），所以项目页的「在素材库
 * 里查看」不能只改 hash：它得同时
 *   1. 把目标项目写进 localStorage（跨重新挂载 / 重新打开仍然记得）；
 *   2. 派发一个 window 事件（同一次挂载里立刻生效，浮层底下的列表直接换筛选）。
 */
export const LIBRARY_LAST_PROJECT_KEY = "tenon.library.lastProjectId";

/** 「在素材库里查看」用来把项目带到已挂载的素材库页。 */
export const LIBRARY_FOCUS_PROJECT_EVENT = "assetvault:focus-project";

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 上次选择的项目 id；没选过（或存储不可用）时返回 null（= 全部项目）。 */
export function readLastLibraryProjectId(): string | null {
  const value = storage()?.getItem(LIBRARY_LAST_PROJECT_KEY)?.trim();
  return value ? value : null;
}

/** 记住（或清除）上次选择的项目，null = 全部项目。 */
export function rememberLibraryProjectId(projectId: string | null): void {
  try {
    if (projectId) storage()?.setItem(LIBRARY_LAST_PROJECT_KEY, projectId);
    else storage()?.removeItem(LIBRARY_LAST_PROJECT_KEY);
  } catch {
    /* 存储被禁用时只保留内存态，不影响本次筛选。 */
  }
}

/** 项目页跳转素材库前调用：记住目标项目，并通知可能已经挂载的素材库页。 */
export function focusLibraryProject(projectId: string | null): void {
  rememberLibraryProjectId(projectId);
  window.dispatchEvent(
    new CustomEvent<string | null>(LIBRARY_FOCUS_PROJECT_EVENT, {
      detail: projectId,
    }),
  );
}
