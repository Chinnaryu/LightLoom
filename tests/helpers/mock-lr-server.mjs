import crypto from 'node:crypto';
import http from 'node:http';

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeWsFrame(text, opcode = 0x1) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(buffer) {
  const frames = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(cursor));
      cursor += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (cursor + maskLen + payloadLen > buffer.length) break;

    let payload = buffer.subarray(cursor + maskLen, cursor + maskLen + payloadLen);
    if (masked) {
      const mask = buffer.subarray(cursor, cursor + 4);
      const unmasked = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i += 1) {
        unmasked[i] = payload[i] ^ mask[i % 4];
      }
      payload = unmasked;
    }

    frames.push({ opcode, payload });
    offset = cursor + maskLen + payloadLen;
  }

  return { frames, remaining: buffer.subarray(offset) };
}

export class MockLightroomServer {
  constructor(options = {}) {
    this.version = options.version ?? '10.1';
    this.issuedGuid = options.issuedGuid ?? '11111111-2222-4333-8444-555555555555';
    this.denyPairing = options.denyPairing ?? false;
    this.pairingDelayMs = options.pairingDelayMs ?? 0;
    this.delayByMessage = new Map();
    this.failSetValueFor = new Set();
    this.tamperReadbackFor = new Map();
    this.sendMalformedNext = false;

    this.ranges = {
      Exposure2012: [-5, 5, 2, 0.1, 0.5],
      Contrast2012: [-100, 100, 0, 1, 10],
      Highlights2012: [-100, 100, 0, 1, 10],
      Shadows2012: [-100, 100, 0, 1, 10],
      Whites2012: [-100, 100, 0, 1, 10],
      Blacks2012: [-100, 100, 0, 1, 10],
      Temperature: [0, 100, 1, 0.5, 5],
      Tint: [-150, 150, 0, 1, 10],
      Vibrance: [-100, 100, 0, 1, 10],
      Saturation: [-100, 100, 0, 1, 10],
      Texture: [-100, 100, 0, 1, 10],
      Clarity2012: [-100, 100, 0, 1, 10],
      Dehaze: [-100, 100, 0, 1, 10],
      PostCropVignetteAmount: [-100, 100, 0, 1, 10],
      Sharpness: [0, 150, 0, 1, 10],
      SharpenRadius: [0.5, 3, 1, 0.1, 0.5],
      SharpenDetail: [0, 100, 0, 1, 10],
      SharpenEdgeMasking: [0, 100, 0, 1, 10],
      LuminanceSmoothing: [0, 100, 0, 1, 10],
      LuminanceNoiseReductionDetail: [0, 100, 0, 1, 10],
      ColorNoiseReduction: [0, 100, 0, 1, 10],
      ColorNoiseReductionDetail: [0, 100, 0, 1, 10],
      LensProfileEnable: [0, 1, 0, 1, 1],
      AutoLateralCA: [0, 1, 0, 1, 1],
      cropLeft: [0, 1, 4, 0.01, 0.05],
      cropRight: [0, 1, 4, 0.01, 0.05],
      cropTop: [0, 1, 4, 0.01, 0.05],
      cropBottom: [0, 1, 4, 0.01, 0.05],
      LocalExposure2012: [-4, 4, 2, 0.05, 0.25],
      LocalShadows2012: [-100, 100, 0, 1, 10],
    };

    this.values = {
      Exposure2012: 0.2500000149011612, // intentional float32 noise
      Contrast2012: 10.000000149011612,
      Highlights2012: -15,
      Shadows2012: 20,
      Whites2012: 5,
      Blacks2012: -5,
      Temperature: 42.5,
      Tint: 4,
      Vibrance: 12,
      Saturation: 0,
      Texture: 5,
      Clarity2012: 0,
      Dehaze: 0,
      PostCropVignetteAmount: 0,
      Sharpness: 40,
      SharpenRadius: 1.0,
      SharpenDetail: 25,
      SharpenEdgeMasking: 0,
      LuminanceSmoothing: 0,
      ColorNoiseReduction: 25,
      LensProfileEnable: 1,
      AutoLateralCA: 1,
      cropLeft: 0,
      cropRight: 1,
      cropTop: 0,
      cropBottom: 1,
      LocalExposure2012: 0,
      LocalShadows2012: 0,
    };

    this.unreadableParams = new Set(['LuminanceNoiseReductionDetail', 'ColorNoiseReductionDetail']);
    this.state = {
      rating: 3,
      colorLabel: 'none',
      flag: 'picked',
      selectedTool: 'loupe',
      whiteBalanceModel: 'absolute',
      isHDR: false,
      isBlackAndWhite: false,
      cropAspectRatio: '3:2',
      isConstrainAspectRatioOn: true,
      isClippingShowing: false,
      selectedMaskName: null,
    };

    this.receivedMessages = [];
    this.sockets = new Set();
    this.server = null;
    this.port = null;
  }

  async start() {
    this.server = http.createServer((_req, res) => {
      res.writeHead(426);
      res.end('Upgrade Required');
    });

    this.server.on('upgrade', (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      if (!key) {
        socket.destroy();
        return;
      }
      const accept = crypto.createHash('sha1').update(`${key}${WS_MAGIC_GUID}`).digest('base64');
      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${accept}`,
          '',
          '',
        ].join('\r\n')
      );

      this.sockets.add(socket);
      let buf = Buffer.alloc(0);

      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        const { frames, remaining } = decodeWsFrames(buf);
        buf = remaining;

        for (const frame of frames) {
          if (frame.opcode === 0x8) {
            socket.end(encodeWsFrame('', 0x8));
            this.sockets.delete(socket);
          } else if (frame.opcode === 0x9) {
            socket.write(encodeWsFrame(frame.payload.toString('utf8'), 0xA));
          } else if (frame.opcode === 0x1) {
            this._handleText(socket, frame.payload.toString('utf8'));
          }
        }
      });

      socket.on('close', () => {
        this.sockets.delete(socket);
      });
      socket.on('error', () => {
        this.sockets.delete(socket);
      });
    });

    await new Promise((resolve) => {
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port;
        resolve();
      });
    });
    return this.port;
  }

  async stop() {
    for (const sock of this.sockets) {
      try {
        sock.destroy();
      } catch {
        // ignore
      }
    }
    this.sockets.clear();
    if (this.server) {
      await new Promise((resolve) => this.server.close(resolve));
      this.server = null;
    }
  }

  sendServerCloseNotice() {
    for (const sock of this.sockets) {
      sock.write(encodeWsFrame(JSON.stringify({ message: 'close' })));
    }
  }

  _sendJson(socket, obj) {
    if (!socket.destroyed) {
      socket.write(encodeWsFrame(JSON.stringify(obj)));
    }
  }

  _handleText(socket, text) {
    let req;
    try {
      req = JSON.parse(text);
    } catch {
      return;
    }
    this.receivedMessages.push(req);

    if (this.sendMalformedNext) {
      this.sendMalformedNext = false;
      socket.write(encodeWsFrame('not-valid-json{{{'));
    }

    const { requestId, message, params = [] } = req;
    const delayMs = message === 'register' ? this.pairingDelayMs : this.delayByMessage.get(message) ?? 0;

    const respond = () => {
      const reply = this._dispatch(message, params);
      if (reply === null) return; // simulate timeout
      this._sendJson(socket, {
        requestId,
        success: reply.success,
        response: reply.response,
      });
    };

    if (delayMs > 0) {
      setTimeout(respond, delayMs);
    } else {
      respond();
    }
  }

  _dispatch(message, params) {
    switch (message) {
      case 'register': {
        if (this.denyPairing) {
          return { success: false, response: ['User denied external controller'] };
        }
        const providedGuid = params[2];
        const guid = providedGuid || this.issuedGuid;
        return { success: true, response: [guid, this.version] };
      }
      case 'appVersionString':
        return { success: true, response: [this.version] };
      case 'appVersionTable':
        return { success: true, response: [{ major: 10, minor: 1, revision: 0 }] };
      case 'getPanelNames':
        return { success: true, response: [['Light', 'Color', 'Effects', 'Detail', 'Optics', 'Crop']] };
      case 'getParameterNames':
        return { success: true, response: [Object.keys(this.ranges)] };
      case 'getRange': {
        const range = this.ranges[params[0]];
        return range ? { success: true, response: range } : { success: false, response: null };
      }
      case 'getDefault': {
        const id = params[0];
        if (!(id in this.ranges)) return { success: false, response: null };
        const defaults = { Temperature: 50, Sharpness: 40, SharpenRadius: 1, SharpenDetail: 25, ColorNoiseReduction: 25, cropRight: 1, cropBottom: 1 };
        return { success: true, response: [defaults[id] ?? 0] };
      }
      case 'getLabel':
        return params[0] in this.ranges ? { success: true, response: [params[0]] } : { success: false, response: null };
      case 'getParameterType':
        return params[0] in this.ranges ? { success: true, response: ['number'] } : { success: false, response: null };
      case 'getValue': {
        const id = params[0];
        if (this.unreadableParams.has(id)) return { success: false, response: null };
        if (id.startsWith('Local') && !this.state.selectedMaskName) return { success: true, response: [null] };
        if (this.tamperReadbackFor.has(id)) return { success: true, response: [this.tamperReadbackFor.get(id)] };
        if (!(id in this.values)) return { success: false, response: null };
        return { success: true, response: [this.values[id]] };
      }
      case 'setValue': {
        const [id, val] = params;
        if (this.failSetValueFor.has(id)) return { success: false, response: ['Simulated failure'] };
        if (!(id in this.ranges)) return { success: false, response: null };
        this.values[id] = val;
        return { success: true, response: [] };
      }
      case 'getRating':
        return { success: true, response: [this.state.rating] };
      case 'getColorLabel':
        return { success: true, response: [this.state.colorLabel] };
      case 'getFlag':
        return { success: true, response: [this.state.flag] };
      case 'getSelectedTool':
        return { success: true, response: [this.state.selectedTool] };
      case 'getWhiteBalanceModel':
        return { success: true, response: [this.state.whiteBalanceModel] };
      case 'isHDROn':
        return { success: true, response: [this.state.isHDR] };
      case 'isBlackAndWhiteOn':
        return { success: true, response: [this.state.isBlackAndWhite] };
      case 'getCropAspectRatio':
        return { success: true, response: [this.state.cropAspectRatio] };
      case 'isConstrainAspectRatioOn':
        return { success: true, response: [this.state.isConstrainAspectRatioOn] };
      case 'isClippingShowing':
        return { success: true, response: [this.state.isClippingShowing] };
      case 'getMaskTypes':
        return { success: true, response: [['smart_selection_subject', 'smart_selection_sky', 'radial_gradient']] };
      case 'getMaskGroupName':
        return this.state.selectedMaskName
          ? { success: true, response: [this.state.selectedMaskName] }
          : { success: true, response: [] };
      default:
        return { success: false, response: ['Unsupported mock command'] };
    }
  }
}
