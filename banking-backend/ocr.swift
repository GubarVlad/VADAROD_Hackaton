import Foundation
import Vision

let url = URL(fileURLWithPath: CommandLine.arguments[1])
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
let supported = try request.supportedRecognitionLanguages()
request.recognitionLanguages = ["ru-RU", "en-US"].filter { supported.contains($0) }
try VNImageRequestHandler(url: url).perform([request])
for line in request.results ?? [] {
    if let candidate = line.topCandidates(1).first { print(candidate.string) }
}
