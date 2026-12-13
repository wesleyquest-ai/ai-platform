const number = new Intl.NumberFormat("en", { maximumSignificantDigits: 3 })

export function cpuLabel(cores: number) {
  return cores < 1 ? `${number.format(cores * 1000)} mCPU` : `${number.format(cores)} cores`
}

export function memoryLabel(bytes: number) {
  const mib = bytes / 1024 ** 2
  return mib < 1024 ? `${number.format(mib)} MiB` : `${number.format(mib / 1024)} GiB`
}
