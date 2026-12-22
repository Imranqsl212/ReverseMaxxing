import AppKit

// The same paths drive the window mark and every size of the Finder icon.
let here = URL(fileURLWithPath:#filePath).deletingLastPathComponent()
let svg = try String(contentsOf:here.appendingPathComponent("mark.svg"),encoding:.utf8)
let logo = CGMutablePath()
for line in svg.components(separatedBy:"<path d=\"").dropFirst() {
    var tokens = line.split(separator:"\"")[0].split(separator:" ").makeIterator()
    func n() -> CGFloat { CGFloat(Double(tokens.next()!)!) }
    func point() -> CGPoint { CGPoint(x:n(), y:n()) }
    while let s = tokens.next() {
        switch s {
        case "M":logo.move(to:point())
        case "H":logo.addLine(to:CGPoint(x:n(),y:logo.currentPoint.y))
        case "L":logo.addLine(to:point())
        case "C":
            let a = point(), b = point(), end = point()
            logo.addCurve(to:end,control1:a,control2:b)
        case "Z":logo.closeSubpath()
        default:fatalError("Unexpected path command")
        }
    }
}
let directory=URL(fileURLWithPath:CommandLine.arguments[1])
let rgb=CGColorSpace(name:CGColorSpace.sRGB)!
func shade(_ hex:Int, _ alpha:CGFloat=1)->CGColor {
    CGColor(colorSpace:rgb,components:[CGFloat(hex>>16)/255,CGFloat((hex>>8)&255)/255,CGFloat(hex&255)/255,alpha])!
}
for side in [16,32,128,256,512] {
    for resolution in [1,2] {
        let n=side*resolution
        let ctx=CGContext(data:nil,width:n,height:n,bitsPerComponent:8,bytesPerRow:0,space:rgb,bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.translateBy(x:0,y:CGFloat(n))
        ctx.scaleBy(x:CGFloat(n)/1024,y:-CGFloat(n)/1024)
        let background=CGPath(roundedRect:CGRect(x:100,y:100,width:824,height:824),cornerWidth:188,cornerHeight:188,transform:nil)
        ctx.saveGState()
        ctx.setShadow(offset:CGSize(width:0,height:-15),blur:23,color:shade(0,0.28))
        ctx.addPath(background)
        ctx.setFillColor(shade(0x121511))
        ctx.fillPath()
        ctx.restoreGState()
        ctx.addPath(background)
        ctx.clip()
        let ramp=CGGradient(colorsSpace:rgb,colors:[shade(0x282e24),shade(0x121511),shade(0x070807)] as CFArray, locations:[0,0.56,1])!
        ctx.drawLinearGradient(ramp,start:CGPoint(x:280,y:100),end:CGPoint(x:690,y:930),options:[.drawsBeforeStartLocation,.drawsAfterEndLocation])
        ctx.addPath(background)
        ctx.setStrokeColor(shade(0xffffff,0.28))
        ctx.setLineWidth(10)
        ctx.strokePath()
        ctx.translateBy(x:192,y:267)
        ctx.scaleBy(x:6.82,y:6.82)
        ctx.addPath(logo)
        ctx.setShadow(offset:CGSize(width:0,height:-1),blur:1,color:shade(0xffffff,0.4))
        ctx.setFillColor(shade(0xc2f75a))
        ctx.fillPath()
        let rep=NSBitmapImageRep(cgImage:ctx.makeImage()!)
        let file="icon_\(side)x\(side)"+(resolution==1 ? "" : "@2x")+".png"
        try rep.representation(using:.png,properties:[:])!.write(to:directory.appendingPathComponent(file))
    }
}
