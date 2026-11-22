; mdLeaf Windows installer (component selection)
; Build with: powershell -ExecutionPolicy Bypass -File installer\windows\build-installer.ps1

Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"

!define APP_NAME "mdLeaf"
!define APP_VERSION "0.1.0"
!define APP_PUBLISHER "mdLeaf Contributors"
!define APP_EXE "mdleaf.exe"
!define SERVE_EXE "mdleaf-serve.exe"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "mdLeaf_${APP_VERSION}_x64-setup.exe"
InstallDir "$LOCALAPPDATA\mdLeaf"
InstallDirRegKey HKCU "Software\mdLeaf" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "启动 mdLeaf"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

Var AssocCheckbox

Section "桌面阅读器（必需）" SEC_DESKTOP
  SectionIn RO
  SetOutPath "$INSTDIR"
  File "mdleaf.exe"
  File "/oname=icon.ico" "icon.ico"

  CreateDirectory "$SMPROGRAMS\mdLeaf"
  CreateShortcut "$SMPROGRAMS\mdLeaf\mdLeaf.lnk" "$INSTDIR\mdleaf.exe"
  CreateShortcut "$DESKTOP\mdLeaf.lnk" "$INSTDIR\mdleaf.exe"

  WriteUninstaller "$INSTDIR\uninstall.exe"

  WriteRegStr HKCU "Software\mdLeaf" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\mdLeaf" "DisplayName" "${APP_NAME} ${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\mdLeaf" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\mdLeaf" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\mdLeaf" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\mdLeaf" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\mdLeaf" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\mdLeaf" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\mdLeaf" "NoRepair" 1
SectionEnd

Section "关联 .md 文件" SEC_ASSOC
  WriteRegStr HKCU "Software\Classes\mdLeaf.md" "" "Markdown 文档"
  WriteRegStr HKCU "Software\Classes\mdLeaf.md\DefaultIcon" "" "$INSTDIR\icon.ico,0"
  WriteRegStr HKCU "Software\Classes\mdLeaf.md\shell\open\command" "" '"$INSTDIR\mdleaf.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\.md" "" "mdLeaf.md"
  WriteRegStr HKCU "Software\Classes\.markdown" "" "mdLeaf.md"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
SectionEnd

Section "局域网共享组件" SEC_SHARE
  SetOutPath "$INSTDIR\resources"
  File "/oname=${SERVE_EXE}" "mdleaf-serve.exe"
  SetOutPath "$INSTDIR"
SectionEnd

Section "开机自动启动共享" SEC_AUTOSTART
  IfFileExists "$INSTDIR\resources\${SERVE_EXE}" 0 +3
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "mdLeafShare" '"$INSTDIR\resources\${SERVE_EXE}" --root "$PROFILE" --port 8081 --quiet'
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_DESKTOP} "mdLeaf 桌面阅读器（双击 .md 打开、大纲、代码高亮、公式与图表）。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_ASSOC} "把 .md / .markdown 文件关联到 mdLeaf（仅当前用户）。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_SHARE} "附带 mdleaf-serve.exe，可在桌面端「共享」面板或命令行启动局域网文件站。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_AUTOSTART} "开机自动以当前用户目录启动局域网文件站（端口 8081，可在应用内修改）。"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Function .onInit
  StrCpy $AssocCheckbox ${BST_CHECKED}
FunctionEnd

Section "Uninstall"
  Delete "$INSTDIR\mdleaf.exe"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\uninstall.exe"
  Delete "$INSTDIR\resources\${SERVE_EXE}"
  RMDir "$INSTDIR\resources"
  RMDir "$INSTDIR"

  Delete "$SMPROGRAMS\mdLeaf\mdLeaf.lnk"
  RMDir "$SMPROGRAMS\mdLeaf"
  Delete "$DESKTOP\mdLeaf.lnk"

  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "mdLeafShare"
  DeleteRegKey HKCU "Software\Classes\mdLeaf.md"
  ReadRegStr $0 HKCU "Software\Classes\.md" ""
  ${If} $0 == "mdLeaf.md"
    DeleteRegValue HKCU "Software\Classes\.md" ""
  ${EndIf}
  ReadRegStr $0 HKCU "Software\Classes\.markdown" ""
  ${If} $0 == "mdLeaf.md"
    DeleteRegValue HKCU "Software\Classes\.markdown" ""
  ${EndIf}
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\mdLeaf"
  DeleteRegKey HKCU "Software\mdLeaf"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
SectionEnd
