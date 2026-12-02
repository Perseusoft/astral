; Default browser (#83): the "registered application" keys that make Windows list
; Astral under Settings > Default apps for http and https. (Not .htm/.html: a local file is refused by the app.) Windows
; 10/11 do not let an installer pick the default; they only let the user pick
; from what is registered here. Referenced from tauri.conf.json
; (bundle.windows.nsis.installerHooks). SHCTX is HKCU for a per-user install and
; HKLM for a per-machine one, the same hive the rest of the installer writes to.
; Not verified on Windows: compiled by the release workflow only.

; Background service (#160): a running astrald.exe cannot be replaced, so the
; installer (also an update) ends the scheduled task first. It exits on its own
; after 5 idle minutes and the bridge starts it again with `schtasks /Run`.
; A failure (task not installed) is ignored.
!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec 'schtasks /End /TN "\Astral\astrald"'
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'schtasks /End /TN "\Astral\astrald"'
  Pop $0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral" "" "Astral"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe"'
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\Capabilities" "ApplicationName" "Astral"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\Capabilities" "ApplicationDescription" "Astral, the AI-agent-driven browser"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\Capabilities\URLAssociations" "http" "AstralURL"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\Capabilities\URLAssociations" "https" "AstralURL"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\Capabilities\Startmenu" "StartMenuInternet" "Astral"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Astral" "Software\Clients\StartMenuInternet\Astral\Capabilities"

  WriteRegStr SHCTX "Software\Classes\AstralURL" "" "Astral URL"
  WriteRegStr SHCTX "Software\Classes\AstralURL" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\AstralURL\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\AstralURL\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --astral-url "%1"'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue SHCTX "Software\RegisteredApplications" "Astral"
  DeleteRegKey SHCTX "Software\Clients\StartMenuInternet\Astral"
  DeleteRegKey SHCTX "Software\Classes\AstralURL"
!macroend
