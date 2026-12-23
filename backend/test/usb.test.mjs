import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { PhoneManager } from '../src/phone.mjs';

test('system adb lists devices, launches the phone app, falls back to a foreground service and cleans up forwarding', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vivo-adb-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const executable = path.join(dir, 'adb.mjs');
  const calls = path.join(dir, 'calls.jsonl');
  await fs.writeFile(executable, [
    '#!/usr/bin/env node',
    "import fs from 'node:fs';",
    'const argv = process.argv.slice(2);',
    'fs.appendFileSync(' + JSON.stringify(calls) + ", JSON.stringify(argv) + '\\n');",
    "if (argv[0] === 'devices') console.log('List of devices attached\\nphone-serial\\tdevice\\nother\\tunauthorized\\n');",
    "if (argv.includes('packages')) console.log('package:com.vivo.pcsuite');",
    "if (argv[3]?.startsWith(\"'am' 'startservice'\")) console.log('Error: background service start refused');",
    "if (argv.includes('tcp:0')) console.log('39871');"
  ].join('\n'), { mode: 0o700 });
  const before = process.env.ADB; process.env.ADB = executable;
  t.after(() => { if (before === undefined) delete process.env.ADB; else process.env.ADB = before; });
  const phones = new PhoneManager({ name: "Linux PC's 桌面" }, { account: null });
  assert.deepEqual(await phones.usbDevices(), [
    { serial: 'phone-serial', state: 'device' }, { serial: 'other', state: 'unauthorized' }
  ]);

  const session = { token: 'connection-token', connectionId: 'connection-id' };
  await phones.connectUsb(session, { serial: 'phone-serial' });
  assert.equal(session.forwardPort, 39871);
  await phones.cleanup(session);

  const argv = (await fs.readFile(calls, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(argv[1], ['-s', 'phone-serial', 'shell', 'pm', 'list', 'packages', 'com.vivo.pcsuite']);
  assert.match(argv[2][3], /^'am' 'start' '-a' 'vivo\.intent\.action\.PCSUITE_INTENT'/);
  assert.match(argv[3][3], /^'am' 'startservice' '-n' 'com\.vivo\.pcsuite\/\.service\.AdbPortalService'/);
  assert.ok(argv[3][3].includes("'pc_name' 'Linux PC'\"'\"'s 桌面'"));
  assert.ok(argv[3][3].includes("'--es' 'user_name' ''"));
  assert.ok(argv[3][3].includes("'token' 'connection-token'"));
  assert.equal(argv[4][3], argv[3][3].replace("'startservice'", "'start-foreground-service'"));
  assert.deepEqual(argv[5], ['-s', 'phone-serial', 'forward', 'tcp:0', 'tcp:10380']);
  assert.deepEqual(argv[6], ['-s', 'phone-serial', 'forward', '--remove', 'tcp:39871']);
});
