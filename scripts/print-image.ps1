# Prints one image to a Windows photo printer with no dialog.
# Made for 4x6" photo printers such as the HiTi P525L (dye-sub, borderless, 300 dpi),
# and also works with inkjets (e.g. EPSON) that offer a 4x6 / 10x15 cm paper size.
#
# - Picks the printer's 4x6" paper by its real size, not its name, because drivers name it
#   "4x6", "6x4", "PC 6x4", "10x15cm", ... and some add a little bleed.
# - Rotates the image itself to match the paper instead of using the driver's Landscape
#   switch, which dye-sub drivers handle inconsistently.
# - Fills the whole sheet (borderless).
#
#   powershell -File print-image.ps1 -Path C:\x.jpg [-Printer "Name"] [-DryRun]
param(
  [Parameter(Mandatory = $true)][string]$Path,
  [string]$Printer = '',
  [switch]$DryRun   # report the paper/orientation that would be used, without printing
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

  # 4x6" paper (sizes are in 1/100 inch). Allow up to 0.25" extra for drivers that add bleed.
  # Skip split / 2-up / 3-up combo / strip media. Prefer a borderless name, then the size closest to 4x6.
  $cands = @($doc.PrinterSettings.PaperSizes | Where-Object {
      $s = [Math]::Min($_.Width, $_.Height); $l = [Math]::Max($_.Width, $_.Height)
      $s -ge 394 -and $s -le 425 -and $l -ge 594 -and $l -le 625 -and $_.PaperName -notmatch 'split|combo|\dup|\d-up|strip|x2'
    } | Sort-Object @{ e = { if ($_.PaperName -match 'borderless|no margin|full bleed') { 0 } else { 1 } } },
                    @{ e = { [Math]::Abs([Math]::Min($_.Width, $_.Height) - 400) + [Math]::Abs([Math]::Max($_.Width, $_.Height) - 600) } })
  $paper = $cands | Select-Object -First 1
  if ($paper) { $doc.DefaultPageSettings.PaperSize = $paper }

  # Never use the driver's Landscape flag; rotate the image to the paper instead.
  $doc.DefaultPageSettings.Landscape = $false
  $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
  $doc.OriginAtMargins = $false

  $ps = $doc.DefaultPageSettings.PaperSize
  $paperWide = $ps.Width -gt $ps.Height
  $imgWide = $img.Width -gt $img.Height
  $rotated = $paperWide -ne $imgWide
  if ($rotated) { $img.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone) }

  $paperName = if ($paper) { $paper.PaperName } else { "printer default paper ($($ps.PaperName)); no 4x6 size found" }
  if ($DryRun) {
    Write-Output "Printer: $($doc.PrinterSettings.PrinterName)"
    Write-Output "Paper:   $paperName ($($ps.Width / 100) x $($ps.Height / 100) in)"
    Write-Output "Rotated: $rotated"
    Write-Output "4x6 candidates: $((@($cands) | ForEach-Object { $_.PaperName }) -join ' | ')"
    return
  }

  $doc.add_PrintPage({
    param($sender, $e)
    # Fill the whole sheet. Graphics origin is the printable corner, so shift by the hard margin
    # (0 on dye-sub printers like the HiTi).
    $page = $e.PageBounds
    $hx = $e.PageSettings.HardMarginX
    $hy = $e.PageSettings.HardMarginY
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
  Write-Output "Sent to $($doc.PrinterSettings.PrinterName) on $paperName"
}
finally {
  $img.Dispose()
}
