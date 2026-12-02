# Regenerate the platform assets from the supplied, unmodified logo.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = $PSScriptRoot
$master = Join-Path $root 'app/assets/branding/myegate-master.png'
$image = [Drawing.Image]::FromFile($master)
try {
  # Select the emblem for small icons. The primary lockup uses the entire source.
  $full = [Drawing.Rectangle]::new(0, 0, $image.Width, $image.Height)
  $emblem = [Drawing.Rectangle]::new(208, 87, 838, 746)
  function Export-Brand([string]$path, [int]$width, [int]$height, [Drawing.Rectangle]$region,
    [double]$fit, [string]$background = '', [switch]$monochrome) {
    $bitmap = [Drawing.Bitmap]::new($width, $height, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $canvas = [Drawing.Graphics]::FromImage($bitmap)
    $attributes = [Drawing.Imaging.ImageAttributes]::new()
    try {
      if ($background) { $canvas.Clear([Drawing.ColorTranslator]::FromHtml($background)) }
      $canvas.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $canvas.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $attributes.SetWrapMode([Drawing.Drawing2D.WrapMode]::TileFlipXY)
      if ($monochrome) {
        $matrix = [Drawing.Imaging.ColorMatrix]::new()
        $matrix.Matrix00 = $matrix.Matrix11 = $matrix.Matrix22 = 0
        $matrix.Matrix40 = $matrix.Matrix41 = $matrix.Matrix42 = 1
        $attributes.SetColorMatrix($matrix)
      }
      $scale = $fit * [Math]::Min($width / $region.Width, $height / $region.Height)
      $w = [int]($region.Width * $scale)
      $h = [int]($region.Height * $scale)
      $target = [Drawing.Rectangle]::new([int](($width - $w) / 2), [int](($height - $h) / 2), $w, $h)
      $canvas.DrawImage($image, $target, $region.X, $region.Y, $region.Width, $region.Height,
        [Drawing.GraphicsUnit]::Pixel, $attributes)
      if ($background) {
        $opaque = $bitmap.Clone([Drawing.Rectangle]::new(0, 0, $width, $height), [Drawing.Imaging.PixelFormat]::Format24bppRgb)
        try { $opaque.Save((Join-Path $root $path), [Drawing.Imaging.ImageFormat]::Png) } finally { $opaque.Dispose() }
      } else {
        $bitmap.Save((Join-Path $root $path), [Drawing.Imaging.ImageFormat]::Png)
      }
    } finally {
      $attributes.Dispose()
      $canvas.Dispose()
      $bitmap.Dispose()
    }
  }
  Export-Brand 'app/assets/branding/myegate-logo.png' 256 256 $emblem .95
  Export-Brand 'app/assets/branding/app-icon.png' 1024 1024 $emblem .80 '#EEF4FF'
  Export-Brand 'app/assets/branding/adaptive-icon.png' 1024 1024 $emblem .59
  Export-Brand 'app/assets/branding/adaptive-monochrome.png' 1024 1024 $emblem .59 -monochrome
  Export-Brand 'app/assets/splash/native-splash-logo.png' 1024 1024 $emblem .94
  Export-Brand 'app/assets/favicon.png' 96 96 $emblem .95
  Export-Brand 'web/myegate-logo.png' 96 96 $emblem .95
  Export-Brand 'landingPage/myegate-favicon.png' 96 96 $emblem .95
  Export-Brand 'landingPage/myegate-brand.png' 384 384 $full 1
  Export-Brand 'landingPage/social-preview.png' 1200 630 $full .93 '#F8FAFC'
} finally { $image.Dispose() }
