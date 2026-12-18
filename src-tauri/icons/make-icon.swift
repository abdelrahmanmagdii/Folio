// Draws Folio's app icon (1024×1024 PNG) on the macOS icon grid. Run: swift icons/make-icon.swift icons/icon.png
import AppKit

let size: CGFloat = 1024
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon.png"
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size), bitsPerSample: 8,
                           samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
let ctx = NSGraphicsContext.current!.cgContext
func rgb(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
    CGColor(red: CGFloat((hex >> 16) & 255) / 255, green: CGFloat((hex >> 8) & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: a)
}

// Body: the standard 824pt rounded square, with a soft drop shadow.
let body = CGRect(x: 100, y: 100, width: 824, height: 824)
let shape = CGPath(roundedRect: body, cornerWidth: 186, cornerHeight: 186, transform: nil)
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -10), blur: 28, color: rgb(0x000000, 0.28))
ctx.addPath(shape); ctx.setFillColor(rgb(0xC96442)); ctx.fillPath()
ctx.restoreGState()

// Gentle top-to-bottom light.
ctx.saveGState()
ctx.addPath(shape); ctx.clip()
let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [rgb(0xD9805F), rgb(0xBA5536)] as CFArray, locations: [0, 1])!
ctx.drawLinearGradient(grad, start: CGPoint(x: 512, y: 924), end: CGPoint(x: 512, y: 100), options: [])
ctx.restoreGState()

// Lines of text, as in the in-app mark: two long, then shorter.
let ink = rgb(0xFAF9F5)
let left: CGFloat = 300, thick: CGFloat = 62
let lines: [(CGFloat, CGFloat)] = [(690, 424), (562, 424), (434, 300), (306, 190)]  // (y center, length)
for (y, len) in lines {
    let r = CGRect(x: left, y: y - thick / 2, width: len, height: thick)
    ctx.addPath(CGPath(roundedRect: r, cornerWidth: thick / 2, cornerHeight: thick / 2, transform: nil))
}
ctx.setFillColor(ink); ctx.fillPath()

NSGraphicsContext.current = nil
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
print("wrote \(out)")
