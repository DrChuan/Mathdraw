!define TOOLBOX_SLIDES_CLASS "MathToolbox.MathSlides.tms"

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro APP_ASSOCIATE_GETFILECLASS $R1 "tms"
  ${If} $R1 != "${TOOLBOX_SLIDES_CLASS}"
    !insertmacro APP_ASSOCIATE "tms" "${TOOLBOX_SLIDES_CLASS}" "MathSlides presentation" "$INSTDIR\tools\mathslides.exe,0" "Open in MathSlides" '"$INSTDIR\tools\mathslides.exe" "%1"'
  ${EndIf}
  !insertmacro UPDATEFILEASSOC
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro APP_ASSOCIATE_GETFILECLASS $R1 "tms"
  ${If} $R1 == "${TOOLBOX_SLIDES_CLASS}"
    !insertmacro APP_UNASSOCIATE "tms" "${TOOLBOX_SLIDES_CLASS}"
  ${Else}
    DeleteRegKey SHELL_CONTEXT "Software\Classes\${TOOLBOX_SLIDES_CLASS}"
  ${EndIf}
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.tms" "${TOOLBOX_SLIDES_CLASS}_backup"
  !insertmacro UPDATEFILEASSOC
!macroend
