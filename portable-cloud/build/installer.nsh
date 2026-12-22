!ifndef BUILD_UNINSTALLER
  !include nsDialogs.nsh
  Var DesktopChoice
  Var DesktopCheckbox

  !macro customInit
    StrCpy $DesktopChoice ${BST_CHECKED}
  !macroend

  !macro customPageAfterChangeDir
    Page custom ShortcutOptions ShortcutOptionsLeave
    Function ShortcutOptions
      ${If} ${isUpdated}
        Abort
      ${EndIf}
      !insertmacro MUI_HEADER_TEXT "Additional shortcuts" "Choose where to access Portable Cloud."
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        Abort
      ${EndIf}
      ${NSD_CreateCheckbox} 0 10u 100% 12u "Create a desktop shortcut"
      Pop $DesktopCheckbox
      ${If} $DesktopChoice != ${BST_UNCHECKED}
        ${NSD_Check} $DesktopCheckbox
      ${EndIf}
      nsDialogs::Show
    FunctionEnd

    Function ShortcutOptionsLeave
      ${NSD_GetState} $DesktopCheckbox $DesktopChoice
    FunctionEnd
  !macroend

  !macro customInstall
    ${If} $DesktopChoice == ${BST_UNCHECKED}
      Delete "$newDesktopLink"
    ${EndIf}
  !macroend
!endif
