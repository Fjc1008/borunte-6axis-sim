'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const { execFile } = require('child_process');

const teacherToken = crypto.randomBytes(16).toString('hex');
const studentToken = crypto.randomBytes(16).toString('hex');
const envPort = Number(process.env.PORT);
const isCloud = Number.isInteger(envPort) && envPort > 0;
const basePort = isCloud ? envPort : 18765;
const maxPortTries = isCloud ? 1 : 10;
const root = __dirname;
const parentRoot = path.dirname(root);
const htmlCandidates = [
  path.join(root, 'index.html'),
  path.join(parentRoot, 'index.html'),
  path.join(root, '打开课件（免安装）.html'),
  path.join(parentRoot, '打开课件（免安装）.html'),
  path.join(root, '六轴结构与示教器.html'),
  path.join(parentRoot, '六轴结构与示教器.html')
];
const file = htmlCandidates.find(p => fs.existsSync(p)) || htmlCandidates[1];
const stateFile = path.join(root, '局域网共享程序.json');
const submissionsFile = path.join(root, '局域网学生提交.json');

// 启动时校验并预压缩前端单文件，大幅降低多人并发扫码时的局域网带宽与磁盘压力
let htmlRaw, htmlGz, htmlEtag;
try {
  htmlRaw = fs.readFileSync(file);
  htmlGz = zlib.gzipSync(htmlRaw, { level: 6 });
  htmlEtag = '"' + crypto.createHash('sha256').update(htmlRaw).digest('hex').slice(0, 16) + '"';
} catch (e) {
  console.error('无法读取课件 HTML 文件，请确认「index.html」位于上级或当前目录：', e.message);
  process.exit(1);
}

let state = { version: 0, program: null, points: {} };
try {
  const read = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  if (Number.isInteger(read.version)) state = read;
} catch (e) {
  if (e.code !== 'ENOENT') {
    console.error('无法读取共享文件，请检查：', e.message);
    process.exit(1);
  }
}

let submissions = [];
try {
  const readSub = JSON.parse(fs.readFileSync(submissionsFile, 'utf8'));
  if (Array.isArray(readSub)) submissions = readSub.slice(0, 500);
} catch (e) {
  if (e.code !== 'ENOENT') {
    console.warn('读取学生提交记录失败，已忽略旧记录：', e.message);
  }
}

function writeJsonAtomic(targetPath, data) {
  const temp = targetPath + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(temp, targetPath);
  } catch (e) {
    try { if (fs.existsSync(temp)) fs.unlinkSync(temp); } catch (_) {}
    throw e;
  }
}

function fields(a){
 const tool=Number.isFinite(a.tool)&&Math.abs(a.tool)<=250?a.tool:0;
 return {scene:String(a.scene||'custom').slice(0,16),tool}
}
function courseReport(r){
 if(!r||!Array.isArray(r.tasks)||r.tasks.length!==6)return null;
 const tasks=r.tasks.map(x=>x===true),score=tasks.reduce((n,x,i)=>n+(x?[10,10,15,15,30,20][i]:0),0);
 return {score,tasks,hints:Number.isSafeInteger(r.hints)?r.hints:0,minutes:Number.isSafeInteger(r.minutes)?r.minutes:0,quiz:r.quiz&&Number.isInteger(r.quiz.score)&&r.quiz.score>=0&&r.quiz.score<=9?{score:r.quiz.score,miss:Array.isArray(r.quiz.miss)?r.quiz.miss.filter(x=>Number.isInteger(x)&&x>0&&x<=9).slice(0,9):[]}:null}
}
function isValidProgramPayload(doc) {
  return (
    doc &&
    typeof doc === 'object' &&
    (doc.name === undefined || (typeof doc.name === 'string' && !!doc.name.trim() && doc.name.length <= 60)) &&
    typeof doc.program === 'string' &&
    doc.program.length <= 50000 &&
    doc.points &&
    typeof doc.points === 'object' &&
    !Array.isArray(doc.points) &&
    Object.keys(doc.points).length <= 1000 &&
    !Object.entries(doc.points).some(
      ([k, v]) =>
        !/^P\d{4}$/.test(k) ||
        !Array.isArray(v) ||
        v.length !== 6 ||
        v.some(n => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 30)
    )
  );
}

// 默认开启“课堂防误触锁定”：学生端扫码可实时跟随大屏、独立模拟与读写共享程序，但不会误触接管教师大屏
let controlLocked = true;
let live = { version: 0, sender: '', angles: [0, 0, 0, 0, 0, 0], joint: 1, page: 'model' };
let signals = { version: 0, inputs: Array(8).fill(0), outputs: Array(8).fill(0), variables: {} };
let activePort = basePort;

// 识别并降权常见虚拟网卡 / VPN / 隧道接口，优先推荐真实局域网（Wi-Fi / 有线 / 热点）地址
const VIRTUAL_IFACE_RE = /vmware|vmnet|virtual|vbox|vethernet|hyper-v|wsl|docker|loopback|tailscale|zerotier|clash|mihomo|sing-box|utun|tun\d|tap|bluetooth|npcap|wireguard|wg\d/i;
const PHYSICAL_IFACE_RE = /wi-fi|wifi|wlan|无线|ethernet|以太网|en0|eth0/i;

function getNetworkEndpoints(portNum) {
  const list = [];
  const seen = new Set();
  const ifaces = os.networkInterfaces();
  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const item of entries) {
      if (item.family !== 'IPv4' || item.internal) continue;
      if (seen.has(item.address)) continue;
      seen.add(item.address);
      const ip = item.address;
      const isVirtual = VIRTUAL_IFACE_RE.test(name) || ip.startsWith('192.168.56.');
      const isLinkLocal = ip.startsWith('169.254.');
      const isPhysicalHint = !isVirtual && PHYSICAL_IFACE_RE.test(name);
      const subnetScore = ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip) ? 2 : 3;
      const score = (isLinkLocal ? 100 : 0) + (isVirtual ? 50 : 0) + (isPhysicalHint ? 0 : 10) + subnetScore;
      list.push({
        url: 'http://' + ip + ':' + portNum,
        ip,
        name,
        virtual: isVirtual || isLinkLocal,
        score
      });
    }
  }
  list.sort((a, b) => a.score - b.score || a.ip.localeCompare(b.ip));
  return list.map(({ url, ip, name, virtual }) => ({ url, ip, name, virtual }));
}

function getRole(tok) {
  if (!tok || typeof tok !== 'string') return null;
  if (tok === teacherToken) return 'teacher';
  if (tok === studentToken) return 'student';
  return null;
}

function send(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(JSON.stringify(body));
}

// 安全读取请求体：按字节累计防止 UTF-8 多字节截断，超限时规范返回 413 提示
function readJsonBody(req, res, maxBytes, handler) {
  const chunks = [];
  let totalBytes = 0;
  let aborted = false;
  req.on('data', chunk => {
    if (aborted) return;
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      aborted = true;
      send(res, 413, { error: '请求数据过大，已拒绝处理' });
      req.resume();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (aborted) return;
    try {
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      handler(parsed);
    } catch (e) {
      send(res, 400, { error: '数据格式错误' });
    }
  });
  req.on('error', () => {
    if (!aborted && !res.headersSent) {
      send(res, 400, { error: '读取请求数据失败' });
    }
  });
}

// SSE 实时推送连接池（记录师生角色，实时统计并广播在线人数）
const sseClients = new Map();
let presenceSeq = 0;

function isClientDead(client) {
  return !client || client.destroyed || client.writableEnded || client.finished || (client.socket && client.socket.destroyed);
}

function pruneDeadClients() {
  let dropped = false;
  for (const client of [...sseClients.keys()]) {
    if (isClientDead(client)) {
      sseClients.delete(client);
      dropped = true;
    }
  }
  if (dropped) presenceSeq++;
  return dropped;
}

function getOnlineStats() {
  pruneDeadClients();
  let teachers = 0, students = 0;
  for (const meta of sseClients.values()) {
    if (meta.role === 'teacher') teachers++;
    else students++;
  }
  return { seq: presenceSeq, total: sseClients.size, teachers, students };
}

function broadcast(eventName, payload, excludeClient) {
  if (!sseClients.size) return;
  const frame = 'event: ' + eventName + '\ndata: ' + JSON.stringify(payload) + '\n\n';
  let dropped = false;
  for (const client of [...sseClients.keys()]) {
    if (client === excludeClient) continue;
    if (isClientDead(client)) {
      sseClients.delete(client);
      dropped = true;
      continue;
    }
    try {
      client.write(frame);
    } catch (e) {
      sseClients.delete(client);
      dropped = true;
    }
  }
  if (dropped) {
    presenceSeq++;
    if (eventName !== 'presence') broadcast('presence', getOnlineStats());
  }
}

setInterval(() => {
  if (!sseClients.size) return;
  let dropped = false;
  for (const client of [...sseClients.keys()]) {
    if (isClientDead(client)) {
      sseClients.delete(client);
      dropped = true;
      continue;
    }
    try {
      client.write(': ping\n\n');
    } catch (e) {
      sseClients.delete(client);
      dropped = true;
    }
  }
  if (dropped) {
    presenceSeq++;
    broadcast('presence', getOnlineStats());
  }
}, 10000).unref();

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (e) {
    return send(res, 400, { error: '请求地址无效' });
  }

  // 静态课件页：支持 ETag 协商缓存与内存 gzip 预压缩
  if (req.method === 'GET' && url.pathname === '/') {
    if (req.headers['if-none-match'] === htmlEtag) {
      res.writeHead(304, {
        'ETag': htmlEtag,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.end();
    }
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    const useGzip = /\bgzip\b/i.test(acceptEnc);
    const headers = {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      'ETag': htmlEtag,
      'Vary': 'Accept-Encoding',
      'X-Content-Type-Options': 'nosniff'
    };
    if (useGzip) {
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = htmlGz.length;
      res.writeHead(200, headers);
      return res.end(htmlGz);
    }
    headers['Content-Length'] = htmlRaw.length;
    res.writeHead(200, headers);
    return res.end(htmlRaw);
  }

  if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: '未找到' });

  // Origin 校验（防御跨站请求）
  if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host && req.headers.origin !== 'https://' + req.headers.host) {
    return send(res, 403, { error: '来源不匹配' });
  }

  // SSE 实时推送接口（EventSource 无法自定义请求头，允许通过查询参数携带 token）
  if (req.method === 'GET' && url.pathname === '/api/events') {
    const role = getRole(url.searchParams.get('token') || req.headers['x-class-token']);
    if (!role) return send(res, 403, { error: '二维码已失效，请重新扫描' });
    if (req.socket) {
      req.socket.setTimeout(0);
      req.socket.setNoDelay(true);
      req.socket.setKeepAlive(true, 10000);
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff'
    });
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    sseClients.set(res, { role });
    presenceSeq++;
    const online = getOnlineStats();
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (sseClients.delete(res)) {
        presenceSeq++;
        broadcast('presence', getOnlineStats());
      }
    };
    // Node.js 16+ 中 req 'close' 会在 GET 请求体读完时立即触发，必须监听 res 'close'/'error' 来判断 SSE 断连
    res.once('close', cleanup);
    res.once('error', cleanup);
    try {
      res.write('event: snapshot\ndata: ' + JSON.stringify({
        role,
        locked: controlLocked,
        live,
        signals,
        sharedVersion: state.version,
        online,
        submissionCount: submissions.length
      }) + '\n\n');
    } catch (e) {
      cleanup();
      return;
    }
    broadcast('presence', online, res);
    return;
  }

  // 常规 REST 接口认证
  const role = getRole(req.headers['x-class-token']);
  if (!role) return send(res, 403, { error: '二维码已失效，请重新扫描' });

  if (req.method === 'GET' && url.pathname === '/api/info') {
    const endpoints = getNetworkEndpoints(activePort);
    return send(res, 200, {
      urls: endpoints.map(e => e.url),
      endpoints,
      role,
      locked: controlLocked,
      shareToken: studentToken,
      online: getOnlineStats(),
      submissionCount: submissions.length
    });
  }

  if (req.method === 'PUT' && url.pathname === '/api/lock') {
    if (role !== 'teacher') return send(res, 403, { error: '仅教师端可切换大屏锁定状态' });
    return readJsonBody(req, res, 1024, body => {
      if (typeof body.locked !== 'boolean') return send(res, 400, { error: '锁定参数无效' });
      controlLocked = body.locked;
      broadcast('lock', { locked: controlLocked });
      return send(res, 200, { locked: controlLocked });
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/signals') return send(res, 200, signals);
  if (req.method === 'PUT' && url.pathname === '/api/signals') {
    if (controlLocked && role !== 'teacher') {
      return send(res, 403, { error: '教师端已开启大屏锁定，仅允许本机模拟信号' });
    }
    return readJsonBody(req, res, 4096, op => {
      if (op && op.kind === 'reset') {
        signals = { version: signals.version + 1, inputs: Array(8).fill(0), outputs: Array(8).fill(0), variables: {} };
        broadcast('signals', signals);
        return send(res, 200, signals);
      }
      if (!op || !['input', 'output', 'variable'].includes(op.kind) || !Number.isSafeInteger(op.value)) {
        return send(res, 400, { error: '信号数据无效' });
      }
      if (op.kind === 'variable') {
        if (typeof op.key !== 'string' || !/^I\d{3}$/.test(op.key)) {
          return send(res, 400, { error: '变量名称无效' });
        }
        signals.variables[op.key] = op.value;
      } else {
        if (!Number.isInteger(op.key) || op.key < 0 || op.key > 7 || ![0, 1].includes(op.value)) {
          return send(res, 400, { error: '信号端口或值无效' });
        }
        signals[op.kind === 'input' ? 'inputs' : 'outputs'][op.key] = op.value;
      }
      signals.version++;
      broadcast('signals', signals);
      return send(res, 200, signals);
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/live') return send(res, 200, live);
  if (req.method === 'PUT' && url.pathname === '/api/live') {
    if (controlLocked && role !== 'teacher') {
      return send(res, 403, { error: '教师端已开启大屏锁定，仅允许跟随观看' });
    }
    return readJsonBody(req, res, 4096, update => {
      if (!['model', 'linked', 'sim', 'pend', 'photos'].includes(update.page)) {
        return send(res, 400, { error: '页面数据无效' });
      }
      if (
        typeof update.sender !== 'string' ||
        !/^[-a-z0-9]{8,64}$/i.test(update.sender) ||
        !Array.isArray(update.angles) ||
        update.angles.length !== 6 ||
        update.angles.some(n => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 30) ||
        !Number.isInteger(update.joint) ||
        update.joint < 1 ||
        update.joint > 6
      ) {
        return send(res, 400, { error: '姿态数据无效' });
      }
      live = {
        version: live.version + 1,
        sender: update.sender,
        angles: update.angles,
        joint: update.joint,
        page: update.page
      };
      broadcast('live', live);
      return send(res, 200, live);
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/shared') return send(res, 200, state);
  if (req.method === 'PUT' && url.pathname === '/api/shared') {
    return readJsonBody(req, res, 600000, next => {
      if(!isValidProgramPayload(next))return send(res,400,{error:'请检查程序或点位数量'});
      if (next.version !== state.version) {
        return send(res, 409, { error: '共享区已被其他设备更新，请先读取后再发布' });
      }
      if (
        (next.name !== undefined && (typeof next.name !== 'string' || !next.name.trim() || next.name.length > 60)) ||
        typeof next.program !== 'string' ||
        next.program.length > 50000 ||
        !next.points ||
        typeof next.points !== 'object' ||
        Array.isArray(next.points) ||
        Object.entries(next.points).some(
          ([k, v]) =>
            !/^P\d{4}$/.test(k) ||
            !Array.isArray(v) ||
            v.length !== 6 ||
            v.some(n => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 30)
        )
      ) {
        return send(res, 400, { error: '程序或点位数据无效' });
      }
      const updated = {
        version: state.version + 1,...fields(next),
        name: (next.name || '共享程序').trim(),
        program: next.program,
        points: next.points
      };
      const temp = stateFile + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
      try {
        fs.writeFileSync(temp, JSON.stringify(updated, null, 2), 'utf8');
        fs.renameSync(temp, stateFile);
        state = updated;
        broadcast('shared', { version: state.version, name: state.name });
        return send(res, 200, { version: state.version });
      } catch (e) {
        try { if (fs.existsSync(temp)) fs.unlinkSync(temp); } catch (_) {}
        return send(res, 500, { error: '保存失败：' + e.message });
      }
    });
  }

  if (req.method==='GET'&&['/api/submissions','/api/submission','/api/archive'].includes(url.pathname)&&role!=='teacher')return send(res,403,{error:'仅教师可查看全班作业'});
  if(req.method==='GET'&&url.pathname==='/api/archive')return send(res,200,{items:submissions});
  if (req.method === 'GET' && url.pathname === '/api/submissions') {
    const items = submissions.map(({ id, studentName, name, lineCount, pointCount, submittedAt, studentNo, className, results, revision, scene }) => ({
      id, studentName, name, lineCount, pointCount, submittedAt, studentNo, className, results, revision, scene
    }));
    return send(res, 200, { items, count: items.length });
  }
  if (req.method === 'GET' && url.pathname === '/api/submission') {
    const id = url.searchParams.get('id') || '';
    const item = submissions.find(x => x.id === id);
    if (!item) return send(res, 404, { error: '未找到该条提交记录' });
    return send(res, 200, item);
  }
  if (req.method === 'POST' && url.pathname === '/api/submissions') {
    return readJsonBody(req, res, 600000, body => {
      if (!body || typeof body.studentName !== 'string' || !body.studentName.trim() || body.studentName.trim().length > 24) {
        return send(res, 400, { error: '请填写 1–24 字的学生姓名或学号' });
      }
      if (!isValidProgramPayload(body)) {
        return send(res, 400, { error: '提交的程序或点位数据无效' });
      }
      const studentName = body.studentName.trim();
      const progName = (body.name || '未命名程序').trim();
      const lineCount = body.program.split(/\r?\n/).filter(l => { const t = l.trim(); return t && !t.startsWith('//'); }).length;
      const pointCount = Object.keys(body.points).length;
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const ss = String(now.getSeconds()).padStart(2, '0');
      const studentNo=String(body.studentNo||'').trim().slice(0,24);
      const className=String(body.className||'').trim().slice(0,24);
      const revision=1+submissions.reduce((v,x)=>x.className===className&&x.studentNo===studentNo&&x.studentName===studentName&&x.name===progName?Math.max(v,x.revision||1):v,0);
      const entry = {
        ...fields(body),studentNo,className,revision,results:courseReport(body.results),
        id: 'sub-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex'),
        studentName,
        name: progName,
        program: body.program,
        points: body.points,
        lineCount,
        pointCount,
        submittedAt: [now.getFullYear(),now.getMonth()+1,now.getDate()].join('-')+' '+hh + ':' + mm + ':' + ss
      };
      const nextList = [entry, ...submissions].slice(0, 500);
      try {
        writeJsonAtomic(submissionsFile, nextList);
        submissions = nextList;
        broadcast('submissions', { count: submissions.length });
        return send(res, 200, { id: entry.id, count: submissions.length });
      } catch (e) {
        return send(res, 500, { error: '保存提交失败：' + e.message });
      }
    });
  }
  if (req.method === 'DELETE' && url.pathname === '/api/submissions') {
    if (role !== 'teacher') return send(res, 403, { error: '仅教师端可管理作业提交箱' });
    const clearAll = url.searchParams.get('all') === '1';
    const id = url.searchParams.get('id') || '';
    const nextList = clearAll ? [] : submissions.filter(x => x.id !== id);
    try {
      writeJsonAtomic(submissionsFile, nextList);
      submissions = nextList;
      broadcast('submissions', { count: submissions.length });
      return send(res, 200, { count: submissions.length });
    } catch (e) {
      return send(res, 500, { error: '清理提交失败：' + e.message });
    }
  }

  return send(res, 404, { error: '未找到' });
});

function startListening(portToTry, attempt) {
  const onError = e => {
    if (e.code === 'EADDRINUSE' && attempt + 1 < maxPortTries) {
      console.log('端口 ' + portToTry + ' 已被占用，正在尝试备用端口 ' + (portToTry + 1) + '...');
      return startListening(portToTry + 1, attempt + 1);
    }
    if (e.code === 'EADDRINUSE') {
      console.error('启动失败：端口 ' + basePort + '–' + portToTry + ' 均被占用，请检查是否已打开课件服务窗口。');
    } else {
      console.error('启动失败：', e.message);
    }
    process.exitCode = 1;
  };
  server.once('error', onError);
  server.listen(portToTry, process.env.BRT_LOCAL_ONLY==='1'?'127.0.0.1':'0.0.0.0', () => {
    server.removeListener('error', onError);
    activePort = portToTry;
    const teacherUrl = 'http://127.0.0.1:' + activePort + '/#token=' + teacherToken;
    const endpoints = getNetworkEndpoints(activePort);
    const lanText = endpoints.length
      ? endpoints.map(e => e.name + (e.virtual ? ' [虚拟网卡]' : '') + ': ' + e.url).join('\n  ')
      : '未检测到可用局域网 IP，请确认电脑已连接 Wi-Fi 或网线';
    console.log('服务运行中（端口 ' + activePort + '），关闭此窗口可停止服务。');
    console.log('教师端本机访问：' + teacherUrl);
    console.log('课堂权限：已默认开启“大屏防误触锁定”（可在页面右上角一键切换）。');
    console.log('手机扫码：请点击页面右上角“扫码”按钮，或前往“程序模拟 → 程序与共享”查看二维码。');
    console.log('可用局域网地址：\n  ' + lanText);
    if (!isCloud && process.platform === 'win32' && process.env.BRT_LOCAL_ONLY!=='1') {
      execFile('rundll32.exe', ['url.dll,FileProtocolHandler', teacherUrl], () => {});
    }
  });
}

startListening(basePort, 0);
