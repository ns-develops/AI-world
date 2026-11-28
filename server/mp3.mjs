// Hjälp för att sätta ihop MP3-filer från ElevenLabs (en per scen) till en enda fil.
// Varje fil börjar med en "Xing/Info"-ram (och ibland en ID3-tagg) som anger filens längd.
// Sätter man ihop filerna rakt av läser webbläsaren bara första rubriken och tror att hela
// ljudet är lika kort som första scenen. Därför tas de rubrikerna bort här.

const BR_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BR_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/** Returnerar ljudramarna utan rubriker, och den exakta längden i sekunder. */
export function cleanMp3(buf) {
  const out = [];
  let seconds = 0;
  let i = 0;
  while (i < buf.length - 4) {
    // ID3v2-tagg ("ID3")
    if (buf[i] === 0x49 && buf[i + 1] === 0x44 && buf[i + 2] === 0x33 && i + 10 <= buf.length) {
      const size = ((buf[i + 6] & 0x7f) << 21) | ((buf[i + 7] & 0x7f) << 14) | ((buf[i + 8] & 0x7f) << 7) | (buf[i + 9] & 0x7f);
      i += 10 + size + (buf[i + 5] & 0x10 ? 10 : 0);
      continue;
    }
    // ID3v1-tagg ("TAG") sist i en fil
    if (buf[i] === 0x54 && buf[i + 1] === 0x41 && buf[i + 2] === 0x47 && buf.length - i === 128) break;

    if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) {
      const ver = (buf[i + 1] >> 3) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
      const layer = (buf[i + 1] >> 1) & 3; // 1 = Layer III
      const bri = (buf[i + 2] >> 4) & 15;
      const sri = (buf[i + 2] >> 2) & 3;
      const pad = (buf[i + 2] >> 1) & 1;
      if (layer === 1 && ver !== 1 && bri > 0 && bri < 15 && sri < 3) {
        const v1 = ver === 3;
        const rate = SR[ver][sri];
        const len = Math.floor(((v1 ? 144000 : 72000) * (v1 ? BR_V1 : BR_V2)[bri]) / rate) + pad;
        if (len < 24 || i + len > buf.length + 1) break;
        const frame = buf.subarray(i, Math.min(i + len, buf.length));
        const head = frame.subarray(4, 60).toString('latin1');
        if (!/Xing|Info|VBRI/.test(head)) {
          out.push(frame);
          seconds += (v1 ? 1152 : 576) / rate;
        }
        i += len;
        continue;
      }
    }
    i += 1;
  }
  return { buffer: Buffer.concat(out), seconds };
}
