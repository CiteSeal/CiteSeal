// Loaded into the app's main process and its engine through CITESEAL_DEV_PRELOAD (development builds only), so the
// recording shows a stand-in computer name and address instead of this computer's. Each process that loads it
// writes a mark file, and record.mjs stops unless both did.
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

os.hostname = () => 'demo-laptop';
os.networkInterfaces = () => ({
  en0: [
    {
      address: '192.168.1.20',
      family: 'IPv4',
      internal: false,
      netmask: '255.255.255.0',
      mac: '00:00:00:00:00:00',
      cidr: '192.168.1.20/24',
    },
  ],
});

const marks = process.env.DEMO_REDACT_MARKS;
if (marks) {
  fs.mkdirSync(marks, { recursive: true });
  fs.writeFileSync(path.join(marks, `${process.type ?? 'node'}-${process.pid}`), '');
}
