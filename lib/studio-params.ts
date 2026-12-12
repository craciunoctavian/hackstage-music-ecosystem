// Hackstage Studio's modules and parameters, as the plugin defines them.
// Generated from the plugin (HackstageStudioTests --write-docs docs, then
// docs/parameters.json) for plugin version 0.1.0. Do not edit by hand;
// regenerate when the plugin's modules or parameters change.

export type StudioParam =
  | { id: string; name: string; type: "number"; unit: string; min: number; max: number; default: number }
  | { id: string; name: string; type: "choice"; choices: string[]; default: string }
  | { id: string; name: string; type: "toggle"; default: boolean }

export type StudioModule = {
  id: string
  name: string
  description: string
  onByDefault?: boolean
  params: StudioParam[]
}

export const studioPluginVersion = "0.1.0"

export const studioModules: StudioModule[] = [
  {
    "id": "global",
    "name": "Level",
    "description": "Plugin input and output gain.",
    "params": [
      {
        "id": "global.input",
        "name": "Input",
        "type": "number",
        "unit": "dB",
        "min": -24.0,
        "max": 24.0,
        "default": 0
      },
      {
        "id": "global.output",
        "name": "Output",
        "type": "number",
        "unit": "dB",
        "min": -24.0,
        "max": 24.0,
        "default": 0
      }
    ]
  },
  {
    "id": "eq",
    "name": "Vocal EQ",
    "description": "High-pass, low shelf, two bell bands and an air shelf for shaping the voice.",
    "onByDefault": true,
    "params": [
      {
        "id": "eq.on",
        "name": "On",
        "type": "toggle",
        "default": true
      },
      {
        "id": "eq.hpf",
        "name": "High-pass",
        "type": "number",
        "unit": "Hz",
        "min": 20.0,
        "max": 600.0,
        "default": 80.0
      },
      {
        "id": "eq.low.freq",
        "name": "Low freq",
        "type": "number",
        "unit": "Hz",
        "min": 40.0,
        "max": 500.0,
        "default": 180.0
      },
      {
        "id": "eq.low.gain",
        "name": "Low gain",
        "type": "number",
        "unit": "dB",
        "min": -15.0,
        "max": 15.0,
        "default": 0.0
      },
      {
        "id": "eq.mid1.freq",
        "name": "Mid 1 freq",
        "type": "number",
        "unit": "Hz",
        "min": 100.0,
        "max": 2500.0,
        "default": 350.0
      },
      {
        "id": "eq.mid1.gain",
        "name": "Mid 1 gain",
        "type": "number",
        "unit": "dB",
        "min": -18.0,
        "max": 18.0,
        "default": 0.0
      },
      {
        "id": "eq.mid1.q",
        "name": "Mid 1 Q",
        "type": "number",
        "unit": "",
        "min": 0.300000011920929,
        "max": 8.0,
        "default": 1.0
      },
      {
        "id": "eq.mid2.freq",
        "name": "Mid 2 freq",
        "type": "number",
        "unit": "Hz",
        "min": 800.0,
        "max": 10000.0,
        "default": 3000.0
      },
      {
        "id": "eq.mid2.gain",
        "name": "Mid 2 gain",
        "type": "number",
        "unit": "dB",
        "min": -18.0,
        "max": 18.0,
        "default": 0.0
      },
      {
        "id": "eq.mid2.q",
        "name": "Mid 2 Q",
        "type": "number",
        "unit": "",
        "min": 0.300000011920929,
        "max": 8.0,
        "default": 1.0
      },
      {
        "id": "eq.air.freq",
        "name": "Air freq",
        "type": "number",
        "unit": "Hz",
        "min": 5000.0,
        "max": 20000.0,
        "default": 12000.0
      },
      {
        "id": "eq.air.gain",
        "name": "Air gain",
        "type": "number",
        "unit": "dB",
        "min": -12.0,
        "max": 15.0,
        "default": 0.0
      },
      {
        "id": "eq.output",
        "name": "Output",
        "type": "number",
        "unit": "dB",
        "min": -18.0,
        "max": 18.0,
        "default": 0.0
      }
    ]
  },
  {
    "id": "comp.fet",
    "name": "FET Comp",
    "description": "Fast peak compressor that pushes the vocal forward. 'All' mode adds aggressive bite.",
    "onByDefault": true,
    "params": [
      {
        "id": "comp.fet.on",
        "name": "On",
        "type": "toggle",
        "default": true
      },
      {
        "id": "comp.fet.threshold",
        "name": "Threshold",
        "type": "number",
        "unit": "dB",
        "min": -48.0,
        "max": 0.0,
        "default": -18.0
      },
      {
        "id": "comp.fet.ratio",
        "name": "Ratio",
        "type": "choice",
        "choices": [
          "2:1",
          "4:1",
          "8:1",
          "12:1",
          "20:1",
          "All"
        ],
        "default": "4:1"
      },
      {
        "id": "comp.fet.attack",
        "name": "Attack",
        "type": "number",
        "unit": "ms",
        "min": 0.019999999552965,
        "max": 20.0,
        "default": 0.800000011920929
      },
      {
        "id": "comp.fet.release",
        "name": "Release",
        "type": "number",
        "unit": "ms",
        "min": 20.0,
        "max": 1200.0,
        "default": 120.0
      },
      {
        "id": "comp.fet.makeup",
        "name": "Makeup",
        "type": "number",
        "unit": "dB",
        "min": 0.0,
        "max": 24.0,
        "default": 4.0
      },
      {
        "id": "comp.fet.mix",
        "name": "Mix",
        "type": "number",
        "unit": "%",
        "min": 0.0,
        "max": 100.0,
        "default": 100.0
      }
    ]
  },
  {
    "id": "deess",
    "name": "De-Esser",
    "description": "Turns down sharp S, T and SH sounds only when they happen.",
    "onByDefault": true,
    "params": [
      {
        "id": "deess.on",
        "name": "On",
        "type": "toggle",
        "default": true
      },
      {
        "id": "deess.freq",
        "name": "Frequency",
        "type": "number",
        "unit": "Hz",
        "min": 2500.0,
        "max": 12000.0,
        "default": 6500.0
      },
      {
        "id": "deess.threshold",
        "name": "Threshold",
        "type": "number",
        "unit": "dB",
        "min": -60.0,
        "max": 0.0,
        "default": -30.0
      },
      {
        "id": "deess.range",
        "name": "Range",
        "type": "number",
        "unit": "dB",
        "min": 0.0,
        "max": 24.0,
        "default": 8.0
      },
      {
        "id": "deess.mode",
        "name": "Mode",
        "type": "choice",
        "choices": [
          "Split",
          "Wide"
        ],
        "default": "Split"
      },
      {
        "id": "deess.listen",
        "name": "Listen",
        "type": "toggle",
        "default": false
      }
    ]
  },
  {
    "id": "comp.opto",
    "name": "Opto Leveler",
    "description": "Smooth optical leveler. Evens out the whole performance without sounding squashed.",
    "onByDefault": false,
    "params": [
      {
        "id": "comp.opto.on",
        "name": "On",
        "type": "toggle",
        "default": false
      },
      {
        "id": "comp.opto.reduction",
        "name": "Peak reduction",
        "type": "number",
        "unit": "%",
        "min": 0.0,
        "max": 100.0,
        "default": 30.0
      },
      {
        "id": "comp.opto.gain",
        "name": "Gain",
        "type": "number",
        "unit": "dB",
        "min": 0.0,
        "max": 24.0,
        "default": 3.0
      },
      {
        "id": "comp.opto.mode",
        "name": "Mode",
        "type": "choice",
        "choices": [
          "Compress",
          "Limit"
        ],
        "default": "Compress"
      },
      {
        "id": "comp.opto.mix",
        "name": "Mix",
        "type": "number",
        "unit": "%",
        "min": 0.0,
        "max": 100.0,
        "default": 100.0
      }
    ]
  },
  {
    "id": "tape",
    "name": "Tape",
    "description": "Soft tape saturation, low-end weight and a gentle top roll-off for glue and warmth.",
    "onByDefault": false,
    "params": [
      {
        "id": "tape.on",
        "name": "On",
        "type": "toggle",
        "default": false
      },
      {
        "id": "tape.drive",
        "name": "Drive",
        "type": "number",
        "unit": "dB",
        "min": 0.0,
        "max": 24.0,
        "default": 6.0
      },
      {
        "id": "tape.bump",
        "name": "Low bump",
        "type": "number",
        "unit": "dB",
        "min": 0.0,
        "max": 6.0,
        "default": 1.5
      },
      {
        "id": "tape.tone",
        "name": "Tone",
        "type": "number",
        "unit": "Hz",
        "min": 4000.0,
        "max": 20000.0,
        "default": 15000.0
      },
      {
        "id": "tape.output",
        "name": "Output",
        "type": "number",
        "unit": "dB",
        "min": -18.0,
        "max": 12.0,
        "default": 0.0
      },
      {
        "id": "tape.mix",
        "name": "Mix",
        "type": "number",
        "unit": "%",
        "min": 0.0,
        "max": 100.0,
        "default": 100.0
      }
    ]
  },
  {
    "id": "doubler",
    "name": "Doubler",
    "description": "Makes one take sound like a stacked double and spreads it wide.",
    "onByDefault": false,
    "params": [
      {
        "id": "doubler.on",
        "name": "On",
        "type": "toggle",
        "default": false
      },
      {
        "id": "doubler.amount",
        "name": "Amount",
        "type": "number",
        "unit": "%",
        "min": 0.0,
        "max": 100.0,
        "default": 50.0
      },
      {
        "id": "doubler.width",
        "name": "Width",
        "type": "number",
        "unit": "%",
        "min": 0.0,
        "max": 100.0,
        "default": 100.0
      },
      {
        "id": "doubler.detune",
        "name": "Detune",
        "type": "number",
        "unit": "cents",
        "min": 0.0,
        "max": 40.0,
        "default": 12.0
      },
      {
        "id": "doubler.delay",
        "name": "Delay",
        "type": "number",
        "unit": "ms",
        "min": 5.0,
        "max": 45.0,
        "default": 18.0
      }
    ]
  },
  {
    "id": "delay",
    "name": "Delay",
    "description": "Clean-to-warm stereo delay that locks to your song's tempo, with ping-pong.",
    "onByDefault": false,
    "params": [
      {
        "id": "delay.on",
        "name": "On",
        "type": "toggle",
        "default": false
      },
      {
        "id": "delay.sync",
        "name": "Tempo sync",
        "type": "toggle",
        "default": true
      },
      {
        "id": "delay.division",
        "name": "Division",
        "type": "choice",
        "choices": [
          "1/2",
          "1/4D",
          "1/4",
          "1/4T",
          "1/8D",
          "1/8",
          "1/8T",
          "1/16"
        ],
        "default": "1/8"
      },
      {
        "id": "delay.time",
        "name": "Time",
        "type": "number",
        "unit": "ms",
        "min": 10.0,
        "max": 2000.0,
        "default": 250.0
      },
      {
        "id": "delay.feedback",
        "name": "Feedback",
        "type": "number",
        "unit": "%",
        "min": 0.0,
        "max": 95.0,
        "default": 30.0
      },
      {
        "id": "delay.pingpong",
        "name": "Ping-pong",
        "type": "toggle",
        "default": true
      },
      {
        "id": "delay.hpf",
        "name": "Low cut",
        "type": "number",
        "unit": "Hz",
        "min": 20.0,
        "max": 2000.0,
        "default": 250.0
      },
      {
        "id": "delay.lpf",
        "name": "High cut",
        "type": "number",
        "unit": "Hz",
        "min": 1000.0,
        "max": 20000.0,
        "default": 6000.0
      },
      {
        "id": "delay.mix",
        "name": "Mix",
        "type": "number",
        "unit": "%",
        "min": 0.0,
        "max": 100.0,
        "default": 20.0
      }
    ]
  },
  {
    "id": "reverb",
    "name": "Reverb",
    "description": "Smooth room-to-hall reverb with pre-delay and a filtered tail that stays out of the way.",
    "onByDefault": false,
    "params": [
      {
        "id": "reverb.on",
        "name": "On",
        "type": "toggle",
        "default": false
      },
      {
        "id": "reverb.size",
        "name": "Size",
        "type": "number",
        "unit": "%",
        "min": 0.0,
        "max": 100.0,
        "default": 55.0
      },
      {
        "id": "reverb.damping",
        "name": "Damping",
        "type": "number",
        "unit": "%",
        "min": 0.0,
        "max": 100.0,
        "default": 50.0
      },
      {
        "id": "reverb.predelay",
        "name": "Pre-delay",
        "type": "number",
        "unit": "ms",
        "min": 0.0,
        "max": 250.0,
        "default": 25.0
      },
      {
        "id": "reverb.width",
        "name": "Width",
        "type": "number",
        "unit": "%",
        "min": 0.0,
        "max": 100.0,
        "default": 100.0
      },
      {
        "id": "reverb.hpf",
        "name": "Low cut",
        "type": "number",
        "unit": "Hz",
        "min": 20.0,
        "max": 1500.0,
        "default": 300.0
      },
      {
        "id": "reverb.lpf",
        "name": "High cut",
        "type": "number",
        "unit": "Hz",
        "min": 1500.0,
        "max": 20000.0,
        "default": 8000.0
      },
      {
        "id": "reverb.mix",
        "name": "Mix",
        "type": "number",
        "unit": "%",
        "min": 0.0,
        "max": 100.0,
        "default": 18.0
      }
    ]
  },
  {
    "id": "limit",
    "name": "Limiter",
    "description": "Clean lookahead brickwall limiter. Makes the vocal louder without letting any peak through.",
    "onByDefault": true,
    "params": [
      {
        "id": "limit.on",
        "name": "On",
        "type": "toggle",
        "default": true
      },
      {
        "id": "limit.input",
        "name": "Input gain",
        "type": "number",
        "unit": "dB",
        "min": 0.0,
        "max": 24.0,
        "default": 0.0
      },
      {
        "id": "limit.ceiling",
        "name": "Ceiling",
        "type": "number",
        "unit": "dB",
        "min": -12.0,
        "max": 0.0,
        "default": -1.0
      },
      {
        "id": "limit.release",
        "name": "Release",
        "type": "number",
        "unit": "ms",
        "min": 5.0,
        "max": 500.0,
        "default": 60.0
      }
    ]
  }
]
