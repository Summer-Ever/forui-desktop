!macro NSIS_HOOK_PREINSTALL
  DetailPrint "正在关闭正在运行的 ${PRODUCTNAME}…"
  nsExec::ExecToLog 'taskkill /IM "${MAINBINARYNAME}.exe"'
  Sleep 1200
  nsExec::ExecToLog 'taskkill /F /IM "${MAINBINARYNAME}.exe"'
  Sleep 400
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "正在关闭正在运行的 ${PRODUCTNAME}…"
  nsExec::ExecToLog 'taskkill /IM "${MAINBINARYNAME}.exe"'
  Sleep 1200
  nsExec::ExecToLog 'taskkill /F /IM "${MAINBINARYNAME}.exe"'
  Sleep 400
!macroend

; 卸载时清掉开机自启项，避免卸载后每次登录都尝试启动已删除的 exe。
!macro NSIS_HOOK_POSTUNINSTALL
  DetailPrint "清理开机自启注册表项…"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
!macroend
