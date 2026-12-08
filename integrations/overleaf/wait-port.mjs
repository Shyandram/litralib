// How long Writer gives each service to open its port (native.mjs). A service that exits stops the start at once (its
// 'exit' handler), so this only bounds a live service that is slow, e.g. web while the disk is busy.
import net from 'node:net'

export const SERVICE_START_TIMEOUT_MS = 180000

export async function waitPort(port, { timeoutMs = SERVICE_START_TIMEOUT_MS, intervalMs = 250, stopping = () => false } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline && !stopping()) {
    const ready = await new Promise(resolve => {
      const socket = net.connect(port, '127.0.0.1')
      socket.once('connect', () => { socket.destroy(); resolve(true) })
      socket.once('error', () => resolve(false))
    })
    if (ready) return
    await new Promise(resolve => setTimeout(resolve, intervalMs))
  }
  throw new Error(`Service on ${port} did not start`)
}
