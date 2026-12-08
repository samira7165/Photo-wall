# Prints one image to a Windows photo printer with no dialog.
# Made for 4x6" photo printers such as the HiTi P525L (dye-sub, borderless, 300 dpi),
# and also works with inkjets (e.g. EPSON) that offer a 4x6 / 10x15 cm paper size.
#
# - Picks the printer's 4x6" paper by its real size, not its name, because drivers name it
#   "4x6", "6x4", "PC 6x4", "10x15cm", ... and some add a little bleed.
# - Rotates the image itself to match the paper instead of using the driver's Landscape
#   switch, which dye-sub drivers handle inconsistently.
# - Puts the whole image on the real 4x6" sheet. Dye-sub drivers (HiTi) use a slightly bigger
#   page (6.15 x 4.13") and trim the edge off; the image is drawn at exactly 4x6 in the middle,
#   and the extra edge is filled by stretching the image's outermost pixels outward (bleed), so
#   wherever the printer cuts, the edge colour simply continues: no white lines, no second copy.
# - -Scale (percent) and -OffsetX / -OffsetY (mm, + = right / down) fine-tune the position
#   for a printer that trims unevenly. Set them on the admin page.
#
#   powershell -File print-image.ps1 -Path C:\x.jpg [-Printer "Name"] [-Scale 100] [-OffsetX 0] [-OffsetY 0] [-DryRun]
param(
  [Parameter(Mandatory = $true)][string]$Path,
  [string]$Printer = '',
  [double]$Scale = 100,
  [double]$OffsetX = 0,
  [double]$OffsetY = 0,
  [string]$PreviewPng = '',  # save what would be printed to this PNG instead of printing
  [switch]$DryRun   # report the paper/orientation that would be used, without printing
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$img = [System.Drawing.Image]::FromFile($Path)
try {
  $doc = New-Object System.Drawing.Printing.PrintDocument
  if ($Printer) { $doc.PrinterSettings.PrinterName = $Printer }
  if (-not $doc.PrinterSettings.IsValid) { throw "Printer not found: $($doc.PrinterSettings.PrinterName)" }
  $pname = $doc.PrinterSettings.PrinterName

  # Is the printer actually there? Windows happily queues jobs for a USB printer that is
  # switched off or unplugged, so check before sending.
  $problem = $null
  try {
    $q = Get-Printer -Name $pname -ErrorAction Stop
    if ($q.PrinterStatus -match 'Paused') { $problem = "$pname is paused in Windows. Open Printers & scanners and resume it." }
    elseif ($q.PrinterStatus -match 'Offline|Error|PaperOut|PaperJam|NoToner|UserIntervention|DoorOpen|NotAvailable') {
      $problem = "$pname reports: $($q.PrinterStatus). Check the printer (power, paper, ribbon)."
    }
  } catch { }
  if (-not $problem) {
    try {
      # Physical (USB) printers have a PrintQueue device that is only "present" while connected.
      $dev = @(Get-PnpDevice -Class PrintQueue -ErrorAction Stop | Where-Object { $_.FriendlyName -eq $pname })
      if ($dev.Count -gt 0 -and -not ($dev | Where-Object { $_.Present })) {
        $problem = "$pname is not connected. Switch it on and check the USB cable."
      }
    } catch { }
  }
  if ($problem -and -not $DryRun -and -not $PreviewPng) { throw $problem }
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
    Write-Output "Adjust:  size $Scale%, right $OffsetX mm, down $OffsetY mm"
    Write-Output "Ready:   $(if ($problem) { "NO - $problem" } else { 'yes' })"
    Write-Output "4x6 candidates: $((@($cands) | ForEach-Object { $_.PaperName }) -join ' | ')"
    return
  }

  # Offsets are given for the image as it looks; turn them with the image if it was rotated.
  $mm = 100 / 25.4
  if ($rotated) { $ox = -$OffsetY * $mm; $oy = $OffsetX * $mm } else { $ox = $OffsetX * $mm; $oy = $OffsetY * $mm }
  $sizeFactor = [Math]::Max(0.5, [Math]::Min(1.5, $Scale / 100))

  # Copy of the image with its outermost row/column of pixels repeated $pad px outward on every side.
  function New-Bled($pad) {
    $W = $img.Width; $H = $img.Height
    $b = New-Object System.Drawing.Bitmap ($W + 2 * $pad), ($H + 2 * $pad)
    $b.SetResolution($img.HorizontalResolution, $img.VerticalResolution)
    $bg = [System.Drawing.Graphics]::FromImage($b)
    $bg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
    $bg.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
    $ia = New-Object System.Drawing.Imaging.ImageAttributes
    $ia.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)  # no transparent fringe at the edges
    $px = [System.Drawing.GraphicsUnit]::Pixel
    $R = { param($x, $y, $w, $h) New-Object System.Drawing.Rectangle $x, $y, $w, $h }
    $bg.DrawImage($img, (& $R $pad $pad $W $H), 0, 0, $W, $H, $px, $ia)                       # image
    $bg.DrawImage($img, (& $R 0 $pad $pad $H), 0, 0, 1, $H, $px, $ia)                          # left
    $bg.DrawImage($img, (& $R ($pad + $W) $pad $pad $H), ($W - 1), 0, 1, $H, $px, $ia)        # right
    $bg.DrawImage($img, (& $R $pad 0 $W $pad), 0, 0, $W, 1, $px, $ia)                          # top
    $bg.DrawImage($img, (& $R $pad ($pad + $H) $W $pad), 0, ($H - 1), $W, 1, $px, $ia)        # bottom
    $bg.DrawImage($img, (& $R 0 0 $pad $pad), 0, 0, 1, 1, $px, $ia)                            # corners
    $bg.DrawImage($img, (& $R ($pad + $W) 0 $pad $pad), ($W - 1), 0, 1, 1, $px, $ia)
    $bg.DrawImage($img, (& $R 0 ($pad + $H) $pad $pad), 0, ($H - 1), 1, 1, $px, $ia)
    $bg.DrawImage($img, (& $R ($pad + $W) ($pad + $H) $pad $pad), ($W - 1), ($H - 1), 1, 1, $px, $ia)
    $bg.Dispose(); $ia.Dispose()
    return $b
  }

  # Draws the sheet. Units are 1/100 inch; $hx/$hy = hard margin (0 on dye-sub printers),
  # because the Graphics origin is the printable corner.
  function Draw-Sheet($g, $page, $hx, $hy) {
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

    # The image itself at exactly 4x6" (the real sheet), centred, plus the fine-tune.
    if ($paper) {
      $tw = if ($page.Width -gt $page.Height) { 600 } else { 400 }
      $th = if ($page.Width -gt $page.Height) { 400 } else { 600 }
      $tw = [Math]::Min($tw, $page.Width); $th = [Math]::Min($th, $page.Height)
    } else { $tw = $page.Width; $th = $page.Height }
    $s1 = [Math]::Max($tw / $img.Width, $th / $img.Height) * $sizeFactor
    $w1 = $img.Width * $s1; $h1 = $img.Height * $s1
    $x1 = ($page.Width - $w1) / 2 - $hx + $ox
    $y1 = ($page.Height - $h1) / 2 - $hy + $oy

    # Bleed: how far the page reaches past the image on its widest side, in image pixels.
    $reach = [Math]::Max([Math]::Max($x1 + $hx, ($page.Width - $hx) - ($x1 + $w1)),
                         [Math]::Max($y1 + $hy, ($page.Height - $hy) - ($y1 + $h1)))
    $pad = [int][Math]::Ceiling([Math]::Max(0, $reach) / $s1) + 4
    $bled = New-Bled $pad
    try {
      $g.DrawImage($bled, [single]($x1 - $pad * $s1), [single]($y1 - $pad * $s1),
                   [single]($bled.Width * $s1), [single]($bled.Height * $s1))
    } finally { $bled.Dispose() }
  }

  # -PreviewPng: render the exact sheet (300 dpi) to a file instead of printing.
  if ($PreviewPng) {
    $pb = $doc.DefaultPageSettings.Bounds
    $bmp = New-Object System.Drawing.Bitmap ([int][Math]::Round($pb.Width * 3)), ([int][Math]::Round($pb.Height * 3))
    $bmp.SetResolution(300, 300)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.Clear([System.Drawing.Color]::White)
    $g.ScaleTransform(3, 3)
    Draw-Sheet $g $pb 0 0
    # Show where the real 4x6" sheet ends (red line); outside it gets trimmed by the printer.
    if ($paper) {
      $tw = if ($pb.Width -gt $pb.Height) { 600 } else { 400 }; $th = if ($pb.Width -gt $pb.Height) { 400 } else { 600 }
      $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::Red), 0.5
      $g.DrawRectangle($pen, [single](($pb.Width - $tw) / 2), [single](($pb.Height - $th) / 2), [single]$tw, [single]$th)
    }
    $g.Dispose(); $bmp.Save($PreviewPng, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
    Write-Output "Preview saved: $PreviewPng"
    return
  }

  $doc.add_PrintPage({
    param($sender, $e)
    Draw-Sheet $e.Graphics $e.PageBounds $e.PageSettings.HardMarginX $e.PageSettings.HardMarginY
    $e.HasMorePages = $false
  })
  $doc.Print()
  Write-Output "Sent to $($doc.PrinterSettings.PrinterName) on $paperName"
}
finally {
  $img.Dispose()
}
