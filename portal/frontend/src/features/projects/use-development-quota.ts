import { useState } from "react"
import { parseQuota, presetFor, toInputs, type Inputs, type Preset } from "./quota-input"
import type { Definition } from "./management-api"

export function useDevelopmentQuota(initial: Definition["development"]) {
  const [state, setState] = useState(() => ({
    inputs: toInputs(initial),
    preset: presetFor(initial),
    advanced: initial.cpuRequestMillis !== initial.cpuLimitMillis ||
      initial.memoryRequestMiB !== initial.memoryLimitMiB,
  }))
  function change(values: Inputs, preset: Preset, advanced = preset === "Custom" && state.advanced) {
    const inputs = advanced ? values : {
      ...values, cpuLimitMillis: values.cpuRequestMillis, memoryLimitMiB: values.memoryRequestMiB,
    }
    setState({ inputs, preset, advanced })
  }
  return { ...state, ...parseQuota(state.inputs), change }
}
