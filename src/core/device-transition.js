// One complete sampling boundary. The caller commits this alongside all other gates.
export function sampleKeyboard(previous, ack, clear, bytes = []) {
  if (clear) return { queue: [], prevAck: ack };
  const pop = ack && !previous.prevAck;
  const queue = previous.queue.slice(pop ? 1 : 0);
  for (const byte of bytes) {
    if (queue.length === 16) break;
    queue.push(byte);
  }
  return { queue, prevAck: ack };
}

export function deviceData(device) {
  return device.mask ?? device.queue[0] ?? 0;
}
