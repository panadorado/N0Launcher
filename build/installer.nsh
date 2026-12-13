; Bố cục:  <thư mục cha>\app   = launcher (cập nhật/gỡ chỉ đụng vào đây)
;          <thư mục cha>\data  = tài nguyên Minecraft
; Trình gỡ mặc định của electron-builder chạy "RMDir /r $INSTDIR" khi cập nhật,
; xoá luôn versions/, saves/, mods/... nếu chúng nằm trong thư mục launcher.

; Trình gỡ của các bản CŨ đã nằm trên máy người dùng nên không sửa được. Bộ cài
; mới bỏ qua nó bằng cách xoá UninstallString rồi chép đè lên bản cũ. Thông tin
; gỡ cài đặt được ghi lại ngay sau khi cài xong.
!macro n0SkipOldUninstaller
  DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
  DeleteRegValue HKEY_CURRENT_USER "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
  !ifdef UNINSTALL_REGISTRY_KEY_2
    DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
    DeleteRegValue HKEY_CURRENT_USER "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
  !endif
!macroend

!include "FileFunc.nsh"

; Xoá đúng các file của launcher trong DIR, không đụng thư mục/file khác.
!macro n0DeleteAppFiles DIR
  Delete "${DIR}\${APP_EXECUTABLE_FILENAME}"
  Delete "${DIR}\${UNINSTALL_FILENAME}"
  Delete "${DIR}\uninstallerIcon.ico"
  Delete "${DIR}\LICENSE.electron.txt"
  Delete "${DIR}\LICENSES.chromium.html"
  Delete "${DIR}\chrome_100_percent.pak"
  Delete "${DIR}\chrome_200_percent.pak"
  Delete "${DIR}\resources.pak"
  Delete "${DIR}\icudtl.dat"
  Delete "${DIR}\snapshot_blob.bin"
  Delete "${DIR}\v8_context_snapshot.bin"
  Delete "${DIR}\d3dcompiler_47.dll"
  Delete "${DIR}\dxcompiler.dll"
  Delete "${DIR}\dxil.dll"
  Delete "${DIR}\ffmpeg.dll"
  Delete "${DIR}\libEGL.dll"
  Delete "${DIR}\libGLESv2.dll"
  Delete "${DIR}\vk_swiftshader.dll"
  Delete "${DIR}\vk_swiftshader_icd.json"
  Delete "${DIR}\vulkan-1.dll"
  RMDir /r "${DIR}\locales"

  ; "resources" cũng là tên thư mục của Minecraft đời cũ: không xoá cả thư mục.
  Delete "${DIR}\resources\app.asar"
  Delete "${DIR}\resources\app-update.yml"
  Delete "${DIR}\resources\elevate.exe"
  RMDir /r "${DIR}\resources\app.asar.unpacked"
  RMDir "${DIR}\resources"
!macroend

; $INSTDIR luôn phải là <thư mục cha>\app
!macro n0UseAppSubfolder
  ${GetFileName} "$INSTDIR" $R9
  ${if} $R9 != "app"
    StrCpy $INSTDIR "$INSTDIR\app"
  ${endif}
!macroend

; Cài có giao diện: đổi thư mục ngay sau bước chọn thư mục (trang này bị bỏ qua).
!macro customPageAfterChangeDir
  Page custom n0AppDirPage
  Function n0AppDirPage
    ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
    ${if} $0 == ""
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${endif}
    !insertmacro n0UseAppSubfolder
    Abort
  FunctionEnd
!macroend

; Chạy trong bước cài, trước khi chép file (kể cả khi tự cập nhật im lặng).
; Khi ghi đè macro này, electron-builder không tự nạp hai dòng dưới.
!include "getProcessInfo.nsh"
Var pid

!macro customCheckAppRunning
  !ifndef BUILD_UNINSTALLER
    ; bản cũ nằm ngay ở thư mục cha: tìm tiến trình đang chạy từ đó
    ${GetFileName} "$INSTDIR" $R9
    ${if} $R9 == "app"
      ${GetParent} "$INSTDIR" $INSTDIR
    ${endif}
  !endif
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
  !ifndef BUILD_UNINSTALLER
    !insertmacro n0UseAppSubfolder
    StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    !insertmacro n0SkipOldUninstaller
    ; dọn file của bản đang cài trong app\ trước khi chép bản mới
    !insertmacro n0DeleteAppFiles "$INSTDIR"
  !endif
!macroend

; Sau khi chép xong bản mới: dọn file rác của bản cũ nằm ở thư mục cha.
!macro customInstall
  ${GetParent} "$INSTDIR" $R8
  ${if} ${FileExists} "$R8\resources\app.asar"
    !insertmacro n0DeleteAppFiles "$R8"
  ${endif}
!macroend

; Cài cho mọi người dùng: tiến trình nâng quyền không gọi macro ở trên.
!macro customInit
  ${if} ${UAC_IsInnerInstance}
    !insertmacro n0SkipOldUninstaller
    DeleteRegValue HKEY_LOCAL_MACHINE "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
    !ifdef UNINSTALL_REGISTRY_KEY_2
      DeleteRegValue HKEY_LOCAL_MACHINE "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
    !endif
  ${endif}
!macroend

; Trình gỡ: chỉ xoá file của launcher. data\ và mọi thứ khác được giữ lại.
!macro customRemoveFiles
  SetOutPath $TEMP
  !insertmacro n0DeleteAppFiles "$INSTDIR"
  RMDir "$INSTDIR" ; chỉ xoá được khi đã rỗng
  ${GetParent} "$INSTDIR" $R8
  RMDir "$R8" ; chỉ xoá được khi đã rỗng
!macroend
