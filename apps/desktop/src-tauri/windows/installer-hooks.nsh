; Default browser (#83): the "registered application" keys that make Windows list
; Astral under Settings > Default apps for http, https, .htm and .html. Windows
; 10/11 do not let an installer pick the default; they only let the user pick
; from what is registered here. Referenced from tauri.conf.json
; (bundle.windows.nsis.installerHooks). SHCTX is HKCU for a per-user install and
; HKLM for a per-machine one, the same hive the rest of the installer writes to.
; Not verified on Windows: compiled by the release workflow only.

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral" "" "Astral"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe"'
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\Capabilities" "ApplicationName" "Astral"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\Capabilities" "ApplicationDescription" "Astral, the AI-agent-driven browser"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\Capabilities\URLAssociations" "http" "AstralURL"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\Capabilities\URLAssociations" "https" "AstralURL"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\Capabilities\FileAssociations" ".htm" "AstralHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\Capabilities\FileAssociations" ".html" "AstralHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Astral\Capabilities\Startmenu" "StartMenuInternet" "Astral"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Astral" "Software\Clients\StartMenuInternet\Astral\Capabilities"

  WriteRegStr SHCTX "Software\Classes\AstralURL" "" "Astral URL"
  WriteRegStr SHCTX "Software\Classes\AstralURL" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\AstralURL\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\AstralURL\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'

  WriteRegStr SHCTX "Software\Classes\AstralHTML" "" "Astral HTML Document"
  WriteRegStr SHCTX "Software\Classes\AstralHTML\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\AstralHTML\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue SHCTX "Software\RegisteredApplications" "Astral"
  DeleteRegKey SHCTX "Software\Clients\StartMenuInternet\Astral"
  DeleteRegKey SHCTX "Software\Classes\AstralURL"
  DeleteRegKey SHCTX "Software\Classes\AstralHTML"
!macroend
