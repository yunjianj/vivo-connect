import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { ApiError, requireThat, tokenFor, abortError } from './core.mjs';
import { request, requestJson, checkBusiness } from './http.mjs';
import { pairLan, discover } from './pairing.mjs';
import { selectInterface } from './network.mjs';
import { receiveClipboard } from './clipboard.mjs';
import { receiveNotification } from './notifications.mjs';
import { rememberCameraStatus } from './camera.mjs';
const exec = promisify(execFile);
const PCS_UI = 'com.vivo.pcsuite';

async function runAdb(args, signal, timeout = 15000) {
  try {
    return await exec(process.env.ADB || 'adb', args, { signal, timeout });
  } catch (error) {
    abortError(signal);
    if (error.code === 'ENOENT') throw new ApiError(503, 'ADB_UNAVAILABLE', 'USB 连接需要安装 Android platform-tools（adb）');
    // The intent can contain session credentials. Keep stderr and argv private.
    throw new ApiError(502, 'ADB_COMMAND_FAILED', 'ADB 操作失败，请检查手机的 USB 调试状态');
  }
}

async function launchAndroid(serial, args, signal) {
  // adb shell evaluates its command on Android. Preserve each argument there too.
  const command = ['am', ...args].map(arg => "'" + String(arg).replaceAll("'", "'\"'\"'") + "'").join(' ');
  const { stdout, stderr } = await runAdb(['-s', serial, 'shell', command], signal);
  if (/^\s*(?:Error(?::|\s)|Exception\b)/im.test(stdout + '\n' + stderr)) {
    throw new ApiError(502, 'ADB_COMMAND_FAILED', '手机未能启动 vivo 互传');
  }
}

export class PhoneManager {
  sessions = new Map();
  heartIntervalMs = 5000;
  heartTimeoutMs = 20000;
  constructor(state, accounts) { this.state = state; this.accounts = accounts; }
  async usbDevices() {
    const { stdout } = await runAdb(['devices']);
    return stdout.split(/\r?\n/).flatMap(line => {
      const match = /^(\S+)\t(\S+)/.exec(line);
      return match ? [{ serial: match[1], state: match[2] }] : [];
    });
  }
  async discover(options) { return discover({ ...options, deviceId: this.state.deviceId, openId: this.accounts.account?.openId }); }
  list() { return [...this.sessions.values()].map(s => this.public(s)); }
  public(s) { return { id: s.id, mode: s.mode, transport: s.transport || s.mode, ip: s.ip, pcIp: s.localIp, serial: s.serial, baseUrl: s.baseUrl, status: s.status,
    phone: s.info, version: s.version, lastMessageAt: s.lastMessageAt, lastError: s.lastError,
    notificationsEnabled: s.status === 'connected' && Boolean(s.notifications),
    autoConnect: s.autoConnect !== false, reconnecting: Boolean(s.reconnecting), needsAuthorization: Boolean(s.needsAuthorization), nextRetryAt: s.retryAt,
    reconnectWait: s.status === 'disconnected' && s.autoConnect !== false ? this.reconnectState?.(s) || null : null }; }
  get(id) { const session = this.sessions.get(id); if (!session) throw new ApiError(404, 'SESSION_NOT_FOUND', '手机会话不存在'); return session; }
  prepareConnection(options) {
    requireThat(['lan', 'usb', 'existing'].includes(options.mode), 'mode 应为 lan、usb 或 existing');
    if (options.mode === 'lan') {
      requireThat(net.isIPv4(options.ip), 'ip 必须是手机实际 IPv4，请使用发现结果中的 ip');
      return { ...options, pcIp: selectInterface(options.pcIp, { targetIp: options.ip }).address };
    }
    if (options.mode === 'existing' && options.pcIp !== undefined) return { ...options, pcIp: selectInterface(options.pcIp, { targetIp: options.ip }).address };
    return options;
  }
  async connect(options, signal, replacing) {
    options = this.prepareConnection(options);
    requireThat(['lan', 'usb', 'existing'].includes(options.mode), 'mode 应为 lan、usb 或 existing');
    const mode = options.mode;
    const connectionId = typeof options.connectionId === 'string' && options.connectionId.length <= 128 ? options.connectionId : crypto.randomUUID();
    const s = { id: crypto.randomUUID(), connectionId, mode, transport: options.transport, preconnect: options.preconnect || replacing?.preconnect, status: 'connecting', isAutoConnect: options.isAutoConnect === true, autoConnect: true, token: options.mode === 'existing' ? options.token : tokenFor(options.pcIp || ''), rejectUnauthorized: options.verifyTls === true };
    requireThat(typeof s.token === 'string' && /^[A-Za-z0-9._~-]{4,256}$/.test(s.token), '连接 token 格式错误');
    this.sessions.set(s.id, s);
    try {
      if (mode === 'usb') await this.connectUsb(s, options, signal);
      else {
        requireThat(net.isIPv4(options.ip), 'ip 必须是手机 IPv4');
        s.ip = options.ip;
        if (options.pcIp) s.localIp = options.pcIp;
        if (mode === 'lan') {
          requireThat(net.isIPv4(options.pcIp), 'pcIp 必须是本机 IPv4');
          await pairLan({ ip: options.ip, state: this.state, account: this.accounts.account, token: s.token, signal, localAddress: s.localIp });
        }
        const port = options.port ?? 10380;
        requireThat(Number.isInteger(port) && port > 0 && port <= 65535, 'port 不合法');
        s.baseUrl = `${options.scheme === 'http' ? 'http' : 'https'}://${s.ip}:${port}`;
      }
      abortError(signal);
      const versionBody = this.versionBody(s);
      if (mode === 'usb') {
        let initial;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            initial = await requestJson(`http://127.0.0.1:${s.forwardPort}/version`, this.options(s, { json: versionBody, method: 'POST', signal, timeout: 4000 }));
            break;
          } catch (error) {
            abortError(signal);
            if (attempt === 2) throw error;
            await delay(1500, undefined, { signal });
          }
        }
        checkBusiness(initial, '/version');
        s.baseUrl = `${options.scheme === 'http' ? 'http' : 'https'}://127.0.0.1:${s.forwardPort}`;
      }
      s.version = checkBusiness(await this.json(s, '/version', versionBody, signal), '/version').data;
      if (Number(s.version?.enpVer || 1) > 1) throw new ApiError(409, 'UNSUPPORTED_PROTOCOL', '手机加密协议版本高于当前实现');
      const user = this.accounts.account;
      const base = await this.json(s, '/base-info', { pc_name: this.state.name, pcDeviceId: this.state.deviceId,
        isLogin: Boolean(user?.openId), openid: user?.openId || '', pcLoginAccount: user?.phone || '',
        isAutoConnect: s.isAutoConnect, pcSystemType: process.env.VIVO_PC_SYSTEM_TYPE || '1', isSupVdfs: false,
        token: s.token, isPcOsSupportExtScreen: false, pcBleId: '', deviceAvatarUri: '' }, signal);
      s.info = checkBusiness(base, '/base-info').data;
      if (replacing && !this.sameDevice(replacing, s)) throw new ApiError(409, 'DEVICE_IDENTITY_MISMATCH', '目标地址上的设备与历史设备不一致');
      await this.heartbeat(s, signal);
      abortError(signal);
      if (s.ws.readyState !== s.ws.OPEN) throw new ApiError(502, 'HEARTBEAT_CLOSED', '手机心跳连接已断开');
      s.status = 'connected'; s.remembered = true; await this.adoptDevice(s, replacing);
      await this.remembered?.save(); return this.public(s);
    } catch (error) {
      await this.cleanup(s); this.sessions.delete(s.id); throw error;
    }
  }
  sameDevice(a, b) {
    const left = a.info || {}, right = b.info || {};
    const ble = value => value === undefined || value === null || String(value) === '0' ? '' : String(value).toLowerCase();
    const x = ble(left.phoneBleId), y = ble(right.phoneBleId);
    if (x && y) return x === y;
    if (left.mobileDeviceId && right.mobileDeviceId) return left.mobileDeviceId === right.mobileDeviceId;
    return Boolean(a.serial && b.serial && a.serial === b.serial);
  }
  async adoptDevice(session, replacing) {
    const previous = [...this.sessions.values()].filter(s => s !== session && (s === replacing || this.sameDevice(s, session)));
    if (!previous.length) return;
    const stableId = replacing?.id || previous[0].id;
    for (const old of previous) {
      await this.onReplace?.(old.id);
      await this.cleanup(old);
      this.sessions.delete(old.id);
    }
    this.sessions.delete(session.id);
    session.id = stableId;
    this.sessions.set(stableId, session);
  }
  versionBody(s) { return { version: '7.0.6', connBaseVersionCode: 1155, pcSuiteVersionCode: 70007,
    timestamp: Date.now(), connectionId: s.connectionId, pcDeviceId: this.state.deviceId, isAutoConnect: s.isAutoConnect === true,
    token: s.token, isOversea: false, pcOsType: 'linux', pcOsVersion: os.release() }; }
  options(s, extra = {}) { return { rejectUnauthorized: s.rejectUnauthorized, localAddress: s.localIp, ...extra,
    headers: { newToken: s.token, version: '7.0.6', 'X-ES-HTTP-VERSION': '1', ...extra.headers } }; }
  json(s, route, body, signal) { return requestJson(s.baseUrl + route, this.options(s, { method: 'POST', json: body, signal })); }
  stream(s, route, extra = {}) { return request(s.baseUrl + route, this.options(s, extra)); }
  async connectUsb(s, options, signal) {
    requireThat(typeof options.serial === 'string' && options.serial.length > 0, 'serial 必填');
    s.serial = options.serial; s.ip = '127.0.0.1';
    const target = ['-s', s.serial];
    const { stdout } = await runAdb([...target, 'shell', 'pm', 'list', 'packages', PCS_UI], signal);
    if (!stdout.split(/\r?\n/).includes('package:' + PCS_UI)) {
      throw new ApiError(409, 'PHONE_APP_MISSING', '请先从 vivo 官方渠道在手机上安装互传');
    }
    await launchAndroid(s.serial, ['start', '-a', 'vivo.intent.action.PCSUITE_INTENT', '-f', '268435456', '--ei', 'intent_from', '1104'], signal);
    const service = ['-n', PCS_UI + '/.service.AdbPortalService', '--es', 'from', 'pc',
      '--es', 'pc_name', this.state.name, '--es', 'token', s.token, '--es', 'user_name', this.accounts.account?.phone || '',
      '--es', 'connectionId', s.connectionId, '--ei', 'isTransferConnect', '0', '--ei', 'foreground', '0'];
    try { await launchAndroid(s.serial, ['startservice', ...service], signal); }
    catch (error) {
      abortError(signal);
      if (error.code !== 'ADB_COMMAND_FAILED') throw error;
      await launchAndroid(s.serial, ['start-foreground-service', ...service], signal);
    }
    // Allocate the port before checking cancellation so cleanup owns the mapping.
    abortError(signal);
    const result = await runAdb([...target, 'forward', 'tcp:0', 'tcp:10380']);
    s.forwardPort = Number(result.stdout.trim());
    if (!Number.isInteger(s.forwardPort) || s.forwardPort <= 0 || s.forwardPort > 65535) throw new Error('ADB did not return allocated forward port');
  }
  async heartbeat(s, signal) {
    const ws = s.ws = new WebSocket(s.baseUrl.replace(/^http/, 'ws') + '/ws/heart-beat',
      ['v1.hc.vivo.com.cn', s.token], { rejectUnauthorized: s.rejectUnauthorized, localAddress: s.localIp, handshakeTimeout: 10000, maxPayload: 4 * 1024 * 1024 });
    ws.on('error', () => { s.status = 'disconnected'; s.lastError = '心跳连接异常'; });
    ws.on('close', () => { clearInterval(s.heartTimer); s.status = 'disconnected'; delete s.clipboard; delete s.notifications; });
    let lastResponse = Date.now();
    ws.on('pong', () => { lastResponse = Date.now(); });
    ws.on('message', (data, isBinary) => {
      s.lastMessageAt = lastResponse = Date.now();
      if (s.status !== 'disconnected') receiveClipboard(s, data, isBinary);
      receiveNotification(s, data, isBinary);
      rememberCameraStatus(s, data, isBinary);
      if (data.toString() === 'close') { s.lastError = '手机关闭了会话'; ws.close(); }
    });
    await once(ws, 'open', { signal });
    ws.send('{"state":"normal"}');
    s.heartTimer = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - lastResponse >= this.heartTimeoutMs) {
        s.status = 'disconnected'; s.lastError = '手机心跳超时'; ws.terminate(); return;
      }
      ws.ping();
      ws.send('{"state":"normal"}');
    }, this.heartIntervalMs);
    s.heartTimer.unref();
  }
  async transferResult(s, outcome, params) {
    const prefix = { success: 'TRANS_FILE_SUCCESS:', fail: 'TRANS_FILE_FAIL:', cancel: 'TRANS_FILE_CANCEL:' }[outcome];
    requireThat(prefix, '传输结果类型无效');
    return this.sendMessage(s, prefix + JSON.stringify(params), 'TRANSFER_NOTIFY_FAILED', '无法通知手机传输结果');
  }
  async sendMessage(s, message, code, messageText) {
    if (s.status !== 'connected' || s.ws?.readyState !== 1) throw new ApiError(502, code, messageText);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new ApiError(504, code, messageText)), 5000);
      try {
        s.ws.send(message, error => {
          clearTimeout(timer);
          if (error) reject(new ApiError(502, code, messageText));
          else resolve();
        });
      } catch {
        clearTimeout(timer);
        reject(new ApiError(502, code, messageText));
      }
    });
  }
  async files(id, params = {}, signal) {
    const s = this.get(id);
    requireThat(s.status === 'connected', '手机会话已断开');
    const value = await this.json(s, '/pc_file_manager/channel', { category: '', data: '', fileCount: 0,
      sortCondition: 0, groupBy: 0, type: 'REQUEST_POSTS_HOMEDATA', pageIndex: 0, pageNumber: 200, firstFlag: false, ...params }, signal);
    if (value?.code !== undefined && String(value.code) !== '0000') throw new ApiError(502, 'FILE_LIST_REJECTED', '手机未允许读取文件', { phoneCode: value.code });
    return value;
  }
  async cleanup(s) {
    delete s.clipboard;
    delete s.notifications;
    clearInterval(s.heartTimer); s.ws?.terminate();
    if (s.forwardPort) await exec(process.env.ADB || 'adb', ['-s', s.serial, 'forward', '--remove', `tcp:${s.forwardPort}`], { timeout: 5000 }).catch(() => {});
  }
  async pause(id) {
    const s = this.get(id); s.autoConnect = false; await this.cleanup(s); s.status = 'disconnected';
    await this.remembered?.save();
    return this.public(s);
  }
  async reconnect(id, signal, { automatic = false } = {}) {
    abortError(signal);
    const s = this.get(id);
    if (s.status === 'connected') return this.public(s);
    if (s.reconnecting) throw new ApiError(409, 'RECONNECT_ACTIVE', '设备正在重新连接');
    if (!automatic) { s.autoConnect = true; s.needsAuthorization = false; }
    s.reconnecting = true;
    try {
      await this.cleanup(s);
      if(s.transport==='wifi-direct') {
        if(!this.reconnectWireless)throw new ApiError(409,'PRECONNECT_UNAVAILABLE','官方 Wi-Fi Direct 预连接尚未就绪');
        return await this.reconnectWireless(s,signal);
      }
      const url = new URL(s.baseUrl);
      const result = await this.connect(s.mode === 'usb'
        ? { mode: 'usb', serial: s.serial, verifyTls: s.rejectUnauthorized, isAutoConnect: true }
        : { mode: 'existing', ip: s.ip, pcIp: s.localIp, token: s.token,
            port: Number(url.port || (url.protocol === 'http:' ? 80 : 443)),
            scheme: url.protocol.slice(0, -1), transport: s.transport || s.mode,
            verifyTls: s.rejectUnauthorized, isAutoConnect: true }, signal, s);
      return result;
    } catch (error) {
      if (!automatic && !signal?.aborted) await this.remembered?.failed(s, error);
      throw error;
    } finally {
      s.reconnecting = false;
      if (!automatic) await this.remembered?.save();
    }
  }
  async disconnect(id) { const s = this.get(id); s.autoConnect = false; await this.cleanup(s); this.sessions.delete(id); await this.remembered?.save(); }
  async forgetAll() { await Promise.all([...this.sessions.values()].map(s => this.cleanup(s))); this.sessions.clear(); await this.remembered?.save(); }
  async close() { this.remembered?.stop(); await this.remembered?.writing; await Promise.all([...this.sessions.values()].map(s => this.cleanup(s))); this.sessions.clear(); }
}
