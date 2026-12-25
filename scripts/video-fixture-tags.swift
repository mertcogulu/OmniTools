// Adds invented phone-style QuickTime metadata to a video (test fixture only).
// Usage: swift scripts/video-fixture-tags.swift <source> <target.mov>
import AVFoundation
let args = CommandLine.arguments
let src = URL(fileURLWithPath: args[1]), dst = URL(fileURLWithPath: args[2])
try? FileManager.default.removeItem(at: dst)
let asset = AVURLAsset(url: src)
let ex = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetPassthrough)!
ex.outputURL = dst
ex.outputFileType = .mov
func item(_ key: String, _ value: String) -> AVMetadataItem {
  let m = AVMutableMetadataItem()
  m.keySpace = .quickTimeMetadata
  m.key = key as NSString
  m.value = value as NSString
  return m
}
ex.metadata = [
  item("com.apple.quicktime.location.ISO6709", "+41.0082+028.9784+039.000/"),
  item("com.apple.quicktime.make", "Apple"),
  item("com.apple.quicktime.model", "iPhone 15 Pro"),
  item("com.apple.quicktime.software", "18.2"),
  item("com.apple.quicktime.creationdate", "2026-06-01T14:30:00+0300"),
  item("com.apple.quicktime.title", "Fixture clip"),
]
let sem = DispatchSemaphore(value: 0)
ex.exportAsynchronously { sem.signal() }
sem.wait()
if ex.status != .completed { FileHandle.standardError.write("export failed: \(ex.error?.localizedDescription ?? "unknown")\n".data(using: .utf8)!); exit(1) }
