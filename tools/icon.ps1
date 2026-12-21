Add-Type -AssemblyName System.Drawing
$stream = [IO.MemoryStream]::new()
$writer = [IO.BinaryWriter]::new($stream)
$writer.Write([int16]0)
$writer.Write([int16]1)
$writer.Write([int16]1)
$writer.Write([int32]0)
$writer.Write([int16]1)
$writer.Write([int16]32)
$bmp = [Drawing.Bitmap]::new(256,256)
$g=[Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode='AntiAlias'
$g.FillEllipse([Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#10171e')),1,1,254,254)
foreach($p in @(@(46,176,97,80,135,80,84,176),@(104,176,155,80,193,80,142,176),@(161,176,186,130,224,130,199,176))){
  $points=for($i=0;$i -lt 8;$i+=2){[Drawing.Point]::new($p[$i]-7,$p[$i+1])}
  $g.FillPolygon([Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#6ce6bb')),[Drawing.Point[]]$points)
}
$png = [IO.MemoryStream]::new()
$bmp.Save($png,[Drawing.Imaging.ImageFormat]::Png)
$writer.Write([int32]$png.Length)
$writer.Write([int32]22)
$writer.Write($png.ToArray())
[IO.File]::WriteAllBytes((Join-Path $PSScriptRoot '../pace.ico'),$stream.ToArray())
$g.Dispose()
$bmp.Dispose()
