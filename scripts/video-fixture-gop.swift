// Re-encodes a test clip as H.264 High profile with B-frames and a keyframe every 15 frames
// (test fixture only); the sound is copied as it is.
// Usage: swift scripts/video-fixture-gop.swift <source> <target.mp4>
import AVFoundation

let args = CommandLine.arguments
let src = URL(fileURLWithPath: args[1]), dst = URL(fileURLWithPath: args[2])
try? FileManager.default.removeItem(at: dst)
let asset = AVURLAsset(url: src)
let sem = DispatchSemaphore(value: 0)
Task {
  do {
    let video = try await asset.loadTracks(withMediaType: .video)[0]
    let audio = try await asset.loadTracks(withMediaType: .audio).first
    let size = try await video.load(.naturalSize)
    let reader = try AVAssetReader(asset: asset)
    let vOut = AVAssetReaderTrackOutput(track: video, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
    reader.add(vOut)
    let aOut = audio.map { AVAssetReaderTrackOutput(track: $0, outputSettings: nil) }
    if let aOut { reader.add(aOut) }
    let writer = try AVAssetWriter(outputURL: dst, fileType: .mp4)
    let vIn = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264,
      AVVideoWidthKey: Int(size.width),
      AVVideoHeightKey: Int(size.height),
      AVVideoCompressionPropertiesKey: [
        AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
        AVVideoMaxKeyFrameIntervalKey: 15,
        AVVideoAllowFrameReorderingKey: true,
        AVVideoAverageBitRateKey: 300_000,
      ],
    ])
    writer.add(vIn)
    var aIn: AVAssetWriterInput?
    if let audio {
      let format = try await audio.load(.formatDescriptions).first
      let input = AVAssetWriterInput(mediaType: .audio, outputSettings: nil, sourceFormatHint: format)
      writer.add(input)
      aIn = input
    }
    reader.startReading()
    writer.startWriting()
    writer.startSession(atSourceTime: .zero)
    func pump(_ input: AVAssetWriterInput, _ output: AVAssetReaderTrackOutput) async {
      await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
        input.requestMediaDataWhenReady(on: DispatchQueue(label: UUID().uuidString)) {
          while input.isReadyForMoreMediaData {
            guard let buffer = output.copyNextSampleBuffer() else {
              input.markAsFinished()
              done.resume()
              return
            }
            input.append(buffer)
          }
        }
      }
    }
    async let v: Void = pump(vIn, vOut)
    if let aIn, let aOut { await pump(aIn, aOut) }
    await v
    await writer.finishWriting()
    if writer.status != .completed {
      FileHandle.standardError.write("encode failed: \(writer.error?.localizedDescription ?? "unknown")\n".data(using: .utf8)!)
      exit(1)
    }
  } catch {
    FileHandle.standardError.write("encode failed: \(error)\n".data(using: .utf8)!)
    exit(1)
  }
  sem.signal()
}
sem.wait()
