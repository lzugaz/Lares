; electron-builder includes this file from buildResources in the Windows installer.

!macro customInstall
  ; The old app, moved aside when its uninstaller failed (patches/app-builder-lib).
  RMDir /r "$INSTDIR.replaced"
!macroend

!macro customUnInstall
  ; Pages installed as apps start Lares itself, so their shortcuts and data go with it. An
  ; update also runs the uninstaller first; it keeps them.
  ${ifNot} ${isUpdated}
    RMDir /r "$APPDATA\Microsoft\Windows\Start Menu\Programs\Lares Apps"
    RMDir /r "$APPDATA\Lares Apps"
    ; Always on: the sign-in entry goes and the lid setting is put back. An update keeps both.
    ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --remove-always-on'
  ${endIf}
!macroend
