// Encodes audio to MP3 off the main thread, so the page and the music stay smooth.
importScripts('./vendor/lamejs.iife.js');

const KBPS = 160;
const FRAME = 1152;
let encoder;

function toInt16(floats) {
  const out = new Int16Array(floats.length);
  for (let i = 0; i < floats.length; i++) out[i] = Math.round(Math.max(-1, Math.min(1, floats[i])) * 32767);
  return out;
}

onmessage = ({ data }) => {
  if (data.type === 'start') {
    encoder = new lamejs.Mp3Encoder(2, data.rate, KBPS);
    postMessage('ready');
    return;
  }
  const pieces = [];
  if (data.type === 'chunk') {
    const left = toInt16(data.left);
    const right = toInt16(data.right);
    for (let i = 0; i < left.length; i += FRAME) {
      pieces.push(new Uint8Array(encoder.encodeBuffer(left.subarray(i, i + FRAME), right.subarray(i, i + FRAME))));
    }
  } else {
    pieces.push(new Uint8Array(encoder.flush()));
  }
  postMessage(new Blob(pieces));
};
