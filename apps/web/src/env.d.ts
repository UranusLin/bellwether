declare module 'virtual:verifier-wasm' {
  /** The verifier Wasm, base64. */
  export const wasmBase64: string;
  /** Its SHA-256, hex, checked at build time against verifier/bellwether_verifier.wasm.sha256. */
  export const wasmSha256: string;
}
