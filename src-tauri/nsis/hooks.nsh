; 安装/卸载/升级前关闭正在运行的实例：先优雅关闭（不带 /F，等同 WM_CLOSE，
; 应用可自行收尾），最多等待约 5 秒（10 × 500ms）；进程仍在才用 /F 强制结束。
; 应用本身没有提供独立的退出命令行，所以优雅路径用 taskkill 不带 /F。
; 注意：只取 nsExec::ExecToStack 栈顶一个值做判断，栈上残留项不影响后续流程；
; 无论返回值解析是否命中，流程都只会「多等一会儿再 /F」，不会误杀或卡死。

!ifndef FORUI_CLOSE_HOOKS_DEFINED
!define FORUI_CLOSE_HOOKS_DEFINED
Var ForuiCloseWait
!endif

!macro NSIS_HOOK_PREINSTALL
  DetailPrint "正在优雅关闭正在运行的 ${PRODUCTNAME}…"
  nsExec::ExecToLog 'taskkill /IM "${MAINBINARYNAME}.exe"'
  StrCpy $ForuiCloseWait 0
forui_close_wait_install:
  nsExec::ExecToStack 'cmd /C tasklist /FI "IMAGENAME eq ${MAINBINARYNAME}.exe" /NH | findstr /I /C:"${MAINBINARYNAME}.exe" >nul'
  Pop $0
  ; 返回值 0 = 进程仍在运行（继续等）；其他值视为已退出（直接收尾）。
  IntCmp $0 0 forui_close_next_install forui_close_done_install forui_close_done_install
forui_close_next_install:
  IntCmp $ForuiCloseWait 10 forui_close_force_install forui_close_sleep_install forui_close_force_install
forui_close_sleep_install:
  Sleep 500
  IntOp $ForuiCloseWait $ForuiCloseWait + 1
  Goto forui_close_wait_install
forui_close_force_install:
  DetailPrint "优雅关闭超时，强制结束 ${PRODUCTNAME}…"
forui_close_done_install:
  nsExec::ExecToLog 'taskkill /F /IM "${MAINBINARYNAME}.exe"'
  Sleep 400
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "正在优雅关闭正在运行的 ${PRODUCTNAME}…"
  nsExec::ExecToLog 'taskkill /IM "${MAINBINARYNAME}.exe"'
  StrCpy $ForuiCloseWait 0
forui_close_wait_uninstall:
  nsExec::ExecToStack 'cmd /C tasklist /FI "IMAGENAME eq ${MAINBINARYNAME}.exe" /NH | findstr /I /C:"${MAINBINARYNAME}.exe" >nul'
  Pop $0
  ; 返回值 0 = 进程仍在运行；其他值视为已退出。
  IntCmp $0 0 0 forui_close_done_uninstall forui_close_next_uninstall
forui_close_next_uninstall:
  IntCmp $ForuiCloseWait 10 forui_close_force_uninstall forui_close_sleep_uninstall forui_close_force_uninstall
forui_close_sleep_uninstall:
  Sleep 500
  IntOp $ForuiCloseWait $ForuiCloseWait + 1
  Goto forui_close_wait_uninstall
forui_close_force_uninstall:
  DetailPrint "优雅关闭超时，强制结束 ${PRODUCTNAME}…"
forui_close_done_uninstall:
  nsExec::ExecToLog 'taskkill /F /IM "${MAINBINARYNAME}.exe"'
  Sleep 400
!macroend

; 卸载时清掉开机自启项，避免卸载后每次登录都尝试启动已删除的 exe。
!macro NSIS_HOOK_POSTUNINSTALL
  DetailPrint "清理开机自启注册表项…"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
  ; TunnelDeck 的独立托盘自启项（即使一般设置未开启也可能存在）。
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ForuiDesktop"
  ; 当前版本的开机自启计划任务（任务名同 login_item.rs 的 TASK_NAME = "ForUI AutoStart"）。
  ; 只删这一个任务；schtasks 在任务不存在时返回非零并打印「找不到」，这里不判断返回值，
  ; 只把输出写进安装日志，不弹窗、不中断卸载。
  nsExec::ExecToLog 'schtasks /Delete /TN "ForUI AutoStart" /F'
  Pop $0
  ; 旧版本遗留的 LegionAuto 提权自启任务，仅尽力清理；权限不足时不阻塞卸载。
  nsExec::ExecToLog 'schtasks /Delete /TN "LegionAuto_Tray" /F'
  nsExec::ExecToLog 'schtasks /Delete /TN "Tenon_Autostart" /F'
  nsExec::ExecToLog 'schtasks /Delete /TN "Tenon_TunnelDeck_Autostart" /F'
!macroend
