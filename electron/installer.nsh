; Автозапуск включает само приложение. После удаления запись вела бы в никуда, при обновлении она нужна.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "app.orbita.desktop"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "app.orbita.desktop"
  ${endIf}
!macroend
