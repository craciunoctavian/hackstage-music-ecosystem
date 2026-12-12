import { vocalFeatures } from "./vocal"
import { analyze } from "./signal"
import { centerPreview } from "./audio"

self.onmessage = ({ data: { left, right, rate, split, lead, bed, extras } }) => {
  try {
    if (lead) self.postMessage({ result: vocalFeatures(lead, bed, extras) })
    else if (split) {
      if (!right) throw new Error("A stereo track is required for center focus.")
      const stems = centerPreview(left, right, rate)
      self.postMessage({ result: stems }, { transfer: [stems.center, stems.backing] })
    } else self.postMessage({ result: analyze(left, right, rate) })
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : "Analysis failed." })
  }
}
