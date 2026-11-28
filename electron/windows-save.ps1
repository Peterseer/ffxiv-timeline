$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Windows.Forms;
public sealed class TimelineDialogOwner : IWin32Window {
    public IntPtr Handle { get; private set; }
    public TimelineDialogOwner(long handle) { Handle = new IntPtr(handle); }
}
'@

$request = ConvertFrom-Json $env:FF14_PNG_SAVE_REQUEST
$owner = New-Object TimelineDialogOwner ([long]$request.owner)
$dialog = New-Object System.Windows.Forms.SaveFileDialog
try {
    $dialog.Title = '保存时间轴图片'
    $dialog.Filter = 'PNG 图片 (*.png)|*.png'
    $dialog.DefaultExt = 'png'
    $dialog.AddExtension = $true
    $dialog.OverwritePrompt = $true
    $dialog.InitialDirectory = $request.directory
    $dialog.FileName = $request.filename
    if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
        [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
        [Console]::Write($dialog.FileName)
    }
} finally {
    $dialog.Dispose()
}
