// Prints the words in a picture: a simulator has no command that reads the screen. usage: swift words.swift <picture>
import Foundation
import Vision

let request = VNRecognizeTextRequest()
try VNImageRequestHandler(url: URL(fileURLWithPath: CommandLine.arguments[1])).perform([request])
print((request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n"))
