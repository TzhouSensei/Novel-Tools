!macro customInstall
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.creator\shell\OpenInCreator" "" "Open in Creator"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.creator\shell\OpenInCreator" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.creator\shell\OpenInCreator\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'

    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.epub\shell\OpenInEReader" "" "Open in EReader"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.epub\shell\OpenInEReader" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.epub\shell\OpenInEReader\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

!macro customUnInstall
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.creator\shell\OpenInCreator"
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.epub\shell\OpenInEReader"
!macroend
