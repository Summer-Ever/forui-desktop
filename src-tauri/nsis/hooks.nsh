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
