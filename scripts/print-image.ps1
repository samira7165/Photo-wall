# Prints one image to a Windows photo printer with no dialog.
# Picks 4x6" paper when the printer has it and fills the whole page (borderless if the
# printer driver has borderless turned on). Orientation follows the image.
#   powershell -File print-image.ps1 -Path C:\x.jpg [-Printer "Name"]
param(
  [Parameter(Mandatory = $true)][string]$Path,
  [string]$Printer = ''
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$img = [System.Drawing.Image]::FromFile($Path)
try {
  $doc = New-Object System.Drawing.Printing.PrintDocument
  if ($Printer) { $doc.PrinterSettings.PrinterName = $Printer }
  if (-not $doc.PrinterSettings.IsValid) { throw "Printer not found: $($doc.PrinterSettings.PrinterName)" }
  $doc.DocumentName = 'Photo Wall'
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController  # no "Printing..." popup

  # 4x6" paper (sizes are in 1/100 inch). Prefer a borderless variant if the driver lists one.
  $sizes = @($doc.PrinterSettings.PaperSizes | Where-Object {
    [Math]::Abs([Math]::Min($_.Width, $_.Height) - 400) -le 6 -and [Math]::Abs([Math]::Max($_.Width, $_.Height) - 600) -le 6
  })
  $paper = ($sizes | Where-Object { $_.PaperName -match 'borderless|no margin' } | Select-Object -First 1)
  if (-not $paper) { $paper = $sizes | Select-Object -First 1 }
  if ($paper) { $doc.DefaultPageSettings.PaperSize = $paper }

  $doc.DefaultPageSettings.Landscape = $img.Width -gt $img.Height
  $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
  $doc.OriginAtMargins = $false

  $doc.add_PrintPage({
    param($sender, $e)
    # Fill the whole sheet. Graphics origin is the printable corner, so shift by the hard margin.
    $page = $e.PageBounds
    $hx = $e.PageSettings.HardMarginX
    $hy = $e.PageSettings.HardMarginY  # already in the page's orientation
    $scale = [Math]::Max($page.Width / $img.Width, $page.Height / $img.Height)
    $w = $img.Width * $scale
    $h = $img.Height * $scale
    $x = ($page.Width - $w) / 2 - $hx
    $y = ($page.Height - $h) / 2 - $hy
    $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $e.Graphics.DrawImage($img, [single]$x, [single]$y, [single]$w, [single]$h)
    $e.HasMorePages = $false
  })
  $doc.Print()
  $paperName = if ($paper) { $paper.PaperName } else { 'printer default paper (no 4x6 size found)' }
  Write-Output "Sent to $($doc.PrinterSettings.PrinterName) on $paperName"
}
finally {
  $img.Dispose()
}
