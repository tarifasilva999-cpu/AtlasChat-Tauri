# Recreate the NSIS artwork from the same mark used by the app.
Add-Type -AssemblyName System.Drawing
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$fonts = [System.Drawing.Text.PrivateFontCollection]::new()
$fonts.AddFontFile((Join-Path $root 'fonts\AtlasSans-Regular.ttf'))
$mark = [System.Drawing.Image]::FromFile((Join-Path $root 'icons\Brand\Luminosity.png'))

function New-InstallerArtwork([string]$Name, [int]$Width, [int]$Height, [int]$MarkSize, [int]$FontSize, [bool]$Sidebar) {
    $bitmap = [System.Drawing.Bitmap]::new($Width, $Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $font = [System.Drawing.Font]::new($fonts.Families[0], $FontSize, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
    try {
        $graphics.Clear([System.Drawing.Color]::Black)
        $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
        $textSize = $graphics.MeasureString('Luminosity', $font)
        if ($Sidebar) {
            $graphics.DrawImage($mark, [System.Drawing.Rectangle]::new(($Width - $MarkSize) / 2, 85, $MarkSize, $MarkSize))
            $graphics.DrawString('Luminosity', $font, [System.Drawing.Brushes]::White, ($Width - $textSize.Width) / 2, 85 + $MarkSize + 14)
        } else {
            $graphics.DrawImage($mark, [System.Drawing.Rectangle]::new(10, ($Height - $MarkSize) / 2, $MarkSize, $MarkSize))
            $graphics.DrawString('Luminosity', $font, [System.Drawing.Brushes]::White, 10 + $MarkSize + 7, ($Height - $textSize.Height) / 2)
        }
        $bitmap.Save((Join-Path $PSScriptRoot $Name), [System.Drawing.Imaging.ImageFormat]::Bmp)
    } finally {
        $font.Dispose()
        $graphics.Dispose()
        $bitmap.Dispose()
    }
}

try {
    New-InstallerArtwork 'sidebar.bmp' 164 314 72 20 $true
    New-InstallerArtwork 'header.bmp' 150 57 27 17 $false
} finally {
    $mark.Dispose()
    $fonts.Dispose()
}
