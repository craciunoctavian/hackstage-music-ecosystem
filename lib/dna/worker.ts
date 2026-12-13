import { vocalFeatures } from "./vocal"
import { discoveryProfile } from "./discovery"
import { analyze } from "./signal"
import { centerPreview } from "./audio"

self.onmessage = ({ data: { left, right, rate, split, discovery, lead, bed, extras } }) => {
  try {
    if (lead) self.postMessage({ result: vocalFeatures(lead, bed, extras) })
    else if (split) {
      if (!right) throw new Error("A stereo track is required for center focus.")
      const stems = centerPreview(left, right, rate)
      self.postMessage({ result: stems }, { transfer: [stems.center, stems.backing] })
    } else {
      const dna = analyze(left, right, rate)
      self.postMessage({ result: discovery ? discoveryProfile(dna, left, right) : dna })
    }
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : "Analysis failed." })
  }
}
