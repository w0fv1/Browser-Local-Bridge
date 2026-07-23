export function decodeBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

export function encodeBase64(value: Uint8Array): string {
  let binary = ""
  for (let index = 0; index < value.length; index += 1) {
    binary += String.fromCharCode(value[index] ?? 0)
  }
  return btoa(binary)
}
