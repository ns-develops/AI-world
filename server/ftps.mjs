// Liten FTPS-klient (FTP med krypterad TLS, "explicit FTP over TLS") utan beroenden.
// Används för att ladda upp hemsidorna från No Website Finder till webbhotellet (t.ex. Loopia).
import net from 'node:net';
import tls from 'node:tls';

const TIMEOUT = 30000;

class Control {
  constructor(socket) {
    this.attach(socket);
  }
  attach(socket) {
    this.socket = socket;
    this.buf = '';
    this.waiters = [];
    this.replies = [];
    socket.setEncoding('utf8');
    socket.on('data', (d) => this.onData(d));
    socket.on('error', (err) => this.fail(err));
  }
  onData(d) {
    this.buf += d;
    // Ett svar kan vara flera rader: "230-...\r\n230 klart"
    for (;;) {
      const m = this.buf.match(/^(\d{3})(?:-[\s\S]*?\r?\n\1 [^\r\n]*|[ ][^\r\n]*)\r?\n/);
      if (!m) break;
      this.buf = this.buf.slice(m[0].length);
      const reply = { code: Number(m[1]), text: m[0].trim() };
      const w = this.waiters.shift();
      if (w) w.resolve(reply);
      else this.replies.push(reply);
    }
  }
  fail(err) {
    for (const w of this.waiters.splice(0)) w.reject(err);
  }
  read() {
    if (this.replies.length) return Promise.resolve(this.replies.shift());
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('FTP-servern svarade inte')), TIMEOUT);
      this.waiters.push({ resolve: (r) => (clearTimeout(t), resolve(r)), reject: (e) => (clearTimeout(t), reject(e)) });
    });
  }
  async send(cmd, ok) {
    this.socket.write(`${cmd}\r\n`);
    const r = await this.read();
    if (ok && !ok.includes(Math.floor(r.code / 100)) && !ok.includes(r.code)) {
      const shown = cmd.startsWith('PASS') ? 'PASS ***' : cmd;
      throw new Error(`FTP: ${shown} → ${r.text}`);
    }
    return r;
  }
}

/** Laddar upp filer: files = [{ path: 'foretag/index.html', content: string|Buffer }] till baseDir. */
export async function upload({ host, port = 21, user, password, baseDir = '/' }, files) {
  const raw = await new Promise((resolve, reject) => {
    const s = net.connect({ host, port }, () => resolve(s));
    s.setTimeout(TIMEOUT, () => s.destroy(new Error('Tidsgräns mot FTP-servern')));
    s.once('error', reject);
  });
  let ctl = new Control(raw);
  try {
    const hello = await ctl.read();
    if (hello.code !== 220) throw new Error(`FTP: ${hello.text}`);
    await ctl.send('AUTH TLS', [234]);
    raw.removeAllListeners('data');
    const secure = await new Promise((resolve, reject) => {
      const t = tls.connect({ socket: raw, servername: host }, () => resolve(t));
      t.once('error', reject);
    });
    ctl = new Control(secure);
    await ctl.send(`USER ${user}`, [3, 2]);
    await ctl.send(`PASS ${password}`, [2]);
    await ctl.send('PBSZ 0', [2]);
    await ctl.send('PROT P', [2]);
    await ctl.send('TYPE I', [2]);

    for (const f of files) {
      const parts = `${baseDir.replace(/\/$/, '')}/${f.path}`.split('/').filter(Boolean);
      const name = parts.pop();
      await ctl.send('CWD /', [2]);
      for (const p of parts) {
        const r = await ctl.send(`CWD ${p}`);
        if (Math.floor(r.code / 100) !== 2) {
          await ctl.send(`MKD ${p}`, [2]);
          await ctl.send(`CWD ${p}`, [2]);
        }
      }
      // Passivt läge: servern talar om vilken port datan ska skickas till
      const pasv = await ctl.send('PASV', [227]);
      const nums = pasv.text.match(/(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/);
      if (!nums) throw new Error(`FTP: oväntat PASV-svar ${pasv.text}`);
      const dataPort = Number(nums[5]) * 256 + Number(nums[6]);
      const data = await new Promise((resolve, reject) => {
        // Samma TLS-session som kontrollkanalen (många servrar kräver det)
        const d = tls.connect({ host, port: dataPort, servername: host, session: secure.getSession() }, () => resolve(d));
        d.setTimeout(TIMEOUT, () => d.destroy(new Error('Tidsgräns vid uppladdning')));
        d.once('error', reject);
      });
      const start = await ctl.send(`STOR ${name}`, [1]);
      if (![125, 150].includes(start.code)) throw new Error(`FTP: ${start.text}`);
      await new Promise((resolve, reject) => {
        data.once('error', reject);
        data.end(typeof f.content === 'string' ? Buffer.from(f.content) : f.content, resolve);
      });
      const done = await ctl.read();
      if (Math.floor(done.code / 100) !== 2) throw new Error(`FTP: ${done.text}`);
    }
    await ctl.send('QUIT').catch(() => {});
  } finally {
    ctl.socket.destroy();
    raw.destroy();
  }
}
