export function loopbackOrigin(port) {
  // Browsers omit :80 from the Origin header, even for explicit --port 80.
  return new URL('http://127.0.0.1:' + port).origin
}
