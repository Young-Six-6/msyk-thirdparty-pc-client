'use strict';

const crypto = require('crypto');

const OSS_BUCKET = 'msyk';
const OSS_ENDPOINT = 'oss-cn-shanghai.aliyuncs.com';
const OSS_PUBLIC_BASE = 'https://msyk.wpstatic.cn/';
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'tif', 'tiff']);
const FILE_FAMILIES = {
  image: IMAGE_EXTENSIONS,
  pdf: new Set(['pdf']),
  document: new Set(['doc', 'docx', 'rtf']),
  spreadsheet: new Set(['xls', 'xlsx', 'csv']),
  presentation: new Set(['ppt', 'pptx']),
  audio: new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac']),
  video: new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv']),
  text: new Set(['txt', 'md', 'json', 'xml', 'html', 'htm']),
  archive: new Set(['zip', 'rar', '7z']),
};
const SUPPORTED_EXTENSIONS = new Set(Object.values(FILE_FAMILIES).flatMap((values) => [...values]));
const CONTENT_TYPES = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  bmp: 'image/bmp', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  rtf: 'application/rtf',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav',
  ogg: 'audio/ogg', flac: 'audio/flac',
  mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime',
  webm: 'video/webm', mkv: 'video/x-matroska',
  txt: 'text/plain', md: 'text/markdown', json: 'application/json',
  xml: 'application/xml', html: 'text/html', htm: 'text/html',
  zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
};
const MAX_FILE_BYTES = 50 * 1024 * 1024;

function md5Hex(value) {
  return crypto.createHash('md5').update(String(value), 'utf8').digest('hex');
}

function objectSources(value) {
  const result = [];
  const queue = [value];
  const seen = new Set();
  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || Array.isArray(current) || seen.has(current)) continue;
    seen.add(current);
    result.push(current);
    for (const key of ['data', 'result', 'object', 'InfoMap', 'infoMap']) {
      if (current[key] && typeof current[key] === 'object' && !Array.isArray(current[key])) {
        queue.push(current[key]);
      }
    }
  }
  return result;
}

function firstValue(source, keys) {
  for (const key of keys) {
    const value = source?.[key];
    if (value !== undefined && value !== null && String(value).trim()) return value;
  }
  return '';
}

function collectArrays(sources, keys) {
  const result = [];
  for (const source of sources) {
    for (const key of keys) {
      if (Array.isArray(source?.[key])) result.push(...source[key].filter((item) => item && typeof item === 'object'));
    }
  }
  return result;
}

function businessData(response, action) {
  if (!response || response.status !== 200) throw new Error(`${action} HTTP ${response?.status || 0}`);
  if (!response.data || typeof response.data !== 'object') throw new Error(`${action}响应异常`);
  const code = String(response.data.code ?? '');
  if (code && code !== '10000') {
    throw new Error(response.data.message || response.data.msg || `${action} code=${code}`);
  }
  return response.data;
}

function normalizeUrl(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || ['--', '-', 'null', 'none', 'undefined', '无'].includes(raw.toLowerCase())) return '';
  if (/^https?:\/\//i.test(raw)) return raw.replace(/^http:/i, 'https:');
  if (raw.startsWith('//')) return `https:${raw}`;
  return `${OSS_PUBLIC_BASE}${raw.replace(/^\/+/, '')}`;
}

function objectKeyFromUrl(value) {
  const url = normalizeUrl(value);
  if (!url) return '';
  try {
    return new URL(url).pathname.replace(/^\/+/, '');
  } catch {
    return url.split('?', 1)[0].replace(/^\/+/, '');
  }
}

function extensionFromPath(value) {
  const clean = String(value || '').split('?', 1)[0];
  const dot = clean.lastIndexOf('.');
  return dot < 0 ? '' : clean.slice(dot + 1).toLowerCase();
}

function fileFamily(extension) {
  for (const [family, extensions] of Object.entries(FILE_FAMILIES)) {
    if (extensions.has(extension)) return family;
  }
  return 'file';
}

function isSupportedFile(value) {
  const extension = extensionFromPath(value);
  return !extension || SUPPORTED_EXTENSIONS.has(extension);
}

function looksLikeFileReference(value) {
  const raw = String(value || '').trim();
  return /^https?:\/\//i.test(raw)
    || raw.startsWith('//')
    || raw.startsWith('/')
    || raw.includes('/')
    || SUPPORTED_EXTENSIONS.has(extensionFromPath(raw));
}

function itemMetadata(ossKey) {
  const extension = extensionFromPath(ossKey);
  const family = fileFamily(extension);
  return {
    extension,
    family,
    previewType: extension === 'csv'
      ? 'text'
      : (['image', 'pdf', 'audio', 'video', 'text'].includes(family) ? family : 'file'),
    fileName: ossKey.slice(ossKey.lastIndexOf('/') + 1) || '未命名文件',
    contentType: CONTENT_TYPES[extension] || 'application/octet-stream',
  };
}

function safeObjectKey(value) {
  const key = String(value || '').replace(/^\/+/, '');
  if (!key || key.includes('..') || key.includes('\\') || key.startsWith('.')) {
    throw new Error('OSS 对象路径无效');
  }
  return key;
}

function addItem(target, category, label, rawUrl) {
  const url = normalizeUrl(rawUrl);
  if (!url || !isSupportedFile(url)) return;
  const ossKey = objectKeyFromUrl(url);
  if (!ossKey) return;
  target.push({ category, label, url, ossKey, ...itemMetadata(ossKey) });
}

function questionMap(resources) {
  const result = new Map();
  for (const resource of resources) {
    const id = String(resource.resId || resource.resourceId || '');
    if (id) result.set(id, [resource.orderNum ?? '?', Number(resource.questionType || 0)]);
  }
  return result;
}

function questionLabel(prefix, item, map) {
  const id = String(item.questionId || item.resId || item.resourceId || '');
  const [order, type] = map.get(id) || [item.orderNum ?? '?', Number(item.questionType || 0)];
  const typeName = { 1: '单选', 2: '多选', 3: '主观', 4: '填空', 5: '判断', 6: '改错' }[type] || '';
  return `${prefix} · 题${order}${typeName ? ` · ${typeName}` : ''}`;
}

function deduplicate(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (seen.has(item.ossKey)) return false;
    seen.add(item.ossKey);
    return true;
  });
}

function responseName(homeworkData, cardData, homeworkId) {
  for (const source of [...objectSources(homeworkData), ...objectSources(cardData)]) {
    const name = firstValue(source, ['homeworkName', 'title']);
    if (name) return String(name);
  }
  return `作业 ${homeworkId}`;
}

function materialDirectoryPrefixes(rawUrls) {
  const prefixes = new Set();
  for (const rawUrl of rawUrls) {
    const key = objectKeyFromUrl(rawUrl);
    if (!key.includes('/')) continue;
    const directory = `${key.slice(0, key.lastIndexOf('/') + 1)}`;
    prefixes.add(directory);
    if (directory.includes('/cut/')) {
      prefixes.add(`${directory.split('/cut/', 1)[0]}/`);
    } else if (extensionFromPath(key) === 'pdf') {
      prefixes.add(`${directory}cut/`);
    }
  }
  return [...prefixes].sort();
}

function xmlDecode(value) {
  return String(value || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

async function netRequest({ method = 'GET', url, headers = {}, body }) {
  const { net } = require('electron');
  return await new Promise((resolve, reject) => {
    const request = net.request({ method, url });
    for (const [name, value] of Object.entries(headers)) request.setHeader(name, value);
    const chunks = [];
    request.on('response', (response) => {
      response.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      response.on('end', () => resolve({
        status: response.statusCode || 0,
        headers: response.headers || {},
        body: Buffer.concat(chunks),
      }));
    });
    request.on('error', reject);
    if (body) request.write(body);
    request.end();
  });
}

async function fetchCredentials(client, studentMode) {
  const form = {};
  if (studentMode) {
    const salt = String(Date.now());
    form.salt = salt;
    form.key = md5Hex(salt + client.secretKey);
  } else {
    form.retry = '0';
  }
  const body = new URLSearchParams(form).toString();
  const response = await netRequest({
    method: 'POST',
    url: `${client.baseUrl}/ws/common/uploadController/getParams`,
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'user-agent': client.userAgent,
    },
    body,
  });
  let data;
  try {
    data = JSON.parse(response.body.toString('utf8'));
  } catch {
    throw new Error('获取 OSS 凭证响应异常');
  }
  const parsed = businessData({ status: response.status, data }, '获取 OSS 凭证');
  for (const field of ['AccessKeyId', 'AccessKeySecret', 'SecurityToken']) {
    if (!parsed[field]) throw new Error(`获取 OSS 凭证缺少 ${field}`);
  }
  return parsed;
}

function ossAuthorization({ method, key = '', credentials, contentMd5 = '', contentType = '', date }) {
  const resource = `/${OSS_BUCKET}/${key}`;
  const stringToSign = `${method}\n${contentMd5}\n${contentType}\n${date}\n`
    + `x-oss-security-token:${credentials.SecurityToken}\n${resource}`;
  const signature = crypto
    .createHmac('sha1', credentials.AccessKeySecret)
    .update(stringToSign)
    .digest('base64');
  return `OSS ${credentials.AccessKeyId}:${signature}`;
}

function encodedObjectUrl(key = '') {
  const encoded = String(key).split('/').map(encodeURIComponent).join('/');
  return `https://${OSS_BUCKET}.${OSS_ENDPOINT}/${encoded}`;
}

async function ossRequest({ method, key = '', credentials, body, contentType = '' }) {
  const date = new Date().toUTCString();
  const contentMd5 = body ? crypto.createHash('md5').update(body).digest('base64') : '';
  const headers = {
    Date: date,
    Authorization: ossAuthorization({ method, key, credentials, contentMd5, contentType, date }),
    'x-oss-security-token': credentials.SecurityToken,
  };
  if (contentMd5) headers['Content-MD5'] = contentMd5;
  if (contentType) headers['Content-Type'] = contentType;
  if (method === 'PUT') {
    headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
    headers.Expires = 'Thu, 01 Jan 1970 00:00:00 GMT';
  }
  return await netRequest({ method, url: encodedObjectUrl(key), headers, body });
}

async function listDirectory(prefix, credentials) {
  const date = new Date().toUTCString();
  const headers = {
    Date: date,
    Authorization: ossAuthorization({ method: 'GET', key: '', credentials, date }),
    'x-oss-security-token': credentials.SecurityToken,
  };
  const url = `https://${OSS_BUCKET}.${OSS_ENDPOINT}/?prefix=${encodeURIComponent(prefix)}&max-keys=1000`;
  const response = await netRequest({ method: 'GET', url, headers });
  if (response.status !== 200) return [];
  const xml = response.body.toString('utf8');
  return [...xml.matchAll(/<Contents>[\s\S]*?<Key>([\s\S]*?)<\/Key>[\s\S]*?<\/Contents>/g)]
    .map((match) => xmlDecode(match[1]).trim())
    .filter((key) => key && !key.endsWith('/') && isSupportedFile(key));
}

function detectImage(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { extension: 'jpg', contentType: 'image/jpeg' };
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { extension: 'png', contentType: 'image/png' };
  }
  if (buffer.length >= 6 && ['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString('ascii'))) {
    return { extension: 'gif', contentType: 'image/gif' };
  }
  if (buffer.length >= 2 && buffer.subarray(0, 2).toString('ascii') === 'BM') {
    return { extension: 'bmp', contentType: 'image/bmp' };
  }
  if (buffer.length >= 12
    && buffer.subarray(0, 4).toString('ascii') === 'RIFF'
    && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { extension: 'webp', contentType: 'image/webp' };
  }
  const tiff = buffer.length >= 4
    && ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0)
      || (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0 && buffer[3] === 0x2a));
  if (tiff) return { extension: 'tiff', contentType: 'image/tiff' };
  throw new Error('所选文件不是受支持的图片');
}

function compatibleFileTypes(targetExtension, uploadExtension) {
  if (!targetExtension) return true;
  if (targetExtension === uploadExtension) return true;
  if (['htm', 'html'].includes(targetExtension) && ['htm', 'html'].includes(uploadExtension)) return true;
  const targetFamily = fileFamily(targetExtension);
  const uploadFamily = fileFamily(uploadExtension);
  return targetFamily === uploadFamily && ['image', 'audio', 'video'].includes(targetFamily);
}

function validateUpload(buffer, fileName, targetKey, declaredContentType) {
  const extension = extensionFromPath(fileName);
  if (!extension || !SUPPORTED_EXTENSIONS.has(extension)) {
    throw new Error('不支持该文件格式');
  }
  const targetExtension = extensionFromPath(targetKey);
  if (!compatibleFileTypes(targetExtension, extension)) {
    throw new Error(`替换文件格式不匹配：目标为 .${targetExtension}，所选文件为 .${extension}`);
  }
  if (IMAGE_EXTENSIONS.has(extension)) return detectImage(buffer);
  if (extension === 'pdf' && buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('所选文件不是有效的 PDF');
  }
  const mappedContentType = CONTENT_TYPES[extension] || 'application/octet-stream';
  const supplied = String(declaredContentType || '').trim().toLowerCase();
  return {
    extension,
    contentType: supplied && supplied !== 'application/octet-stream' ? supplied : mappedContentType,
  };
}

async function fetchHomework(client, homeworkId) {
  const homeworkResponse = await client.homeworkStatus({ homeworkId, modifyNum: 0 });
  const homework = businessData(homeworkResponse, '获取作业');
  let card = {};
  try {
    const cardResponse = await client.getHomeworkCardInfo({ homeworkId, modifyNum: 0 });
    card = businessData(cardResponse, '获取答题卡');
  } catch {
    card = {};
  }
  return { homework, card };
}

async function collectItems(client, homeworkId, includeDirectories = true) {
  const { homework, card } = await fetchHomework(client, homeworkId);
  const homeworkSources = objectSources(homework);
  const cardSources = objectSources(card);
  const resources = collectArrays(homeworkSources, ['resourceList']);
  const qMap = questionMap(resources);
  const items = [];
  const materialUrls = [];

  for (const entry of collectArrays(homeworkSources, ['studentHomeworkAnswers'])) {
    addItem(items, '学生答案', questionLabel('学生答案', entry, qMap), firstValue(entry, ['pictureUrl', 'url', 'resourceUrl', 'picUrl', 'audioUrl', 'voiceUrl', 'videoUrl', 'fileUrl']));
  }
  for (const entry of collectArrays(homeworkSources, ['studentAnswerList'])) {
    const bitId = entry.bitmapId ?? entry.bitId ?? '-1';
    addItem(items, '学生答案', `${questionLabel('学生文件', entry, qMap)} · bit=${bitId}`, firstValue(entry, ['pictureUrl', 'url', 'resourceUrl', 'picUrl', 'audioUrl', 'voiceUrl', 'videoUrl', 'fileUrl']));
  }
  for (const entry of collectArrays(homeworkSources, ['studentAudioList', 'studentVoiceList', 'studentVideoList', 'studentFileList'])) {
    addItem(items, '学生答案', questionLabel('学生文件', entry, qMap), firstValue(entry, ['url', 'resourceUrl', 'audioUrl', 'voiceUrl', 'videoUrl', 'fileUrl']));
  }
  for (const resource of resources) {
    const uploads = ['upLoadPicList', 'upLoadAudioList', 'upLoadVoiceList', 'upLoadVideoList', 'upLoadFileList']
      .flatMap((key) => Array.isArray(resource[key]) ? resource[key] : []);
    for (const entry of uploads) {
      addItem(items, '学生答案', `学生上传 · 题${resource.orderNum ?? '?'}`, firstValue(entry, ['url', 'pictureUrl', 'resourceUrl', 'picUrl', 'audioUrl', 'voiceUrl', 'videoUrl', 'fileUrl']));
    }
  }
  for (const entry of collectArrays(cardSources, ['homeworkCardList'])) {
    addItem(items, '学生答案', `答题卡文件 · 题${entry.orderNum ?? entry.serialNumber ?? '?'}`, firstValue(entry, ['pictureUrl', 'url', 'audioUrl', 'voiceUrl', 'videoUrl', 'fileUrl']));
  }

  if (!items.some((item) => item.category === '学生答案')) {
    for (const resource of resources) {
      const resourceId = String(resource.resId || resource.resourceId || '');
      if (!resourceId) continue;
      try {
        const answerResponse = await client.postSigned('/ws/student/homework/studentHomework/getHomeworkAnswer', {
          homeworkId,
          resourceId,
          studentId: client.session.studentId,
          unitId: client.session.unitId,
          modifyNum: String(firstValue(homework, ['modifyNum']) || 0),
        });
        const answer = businessData(answerResponse, '读取逐题答案');
        const answerSources = objectSources(answer);
        let candidates = collectArrays(answerSources, ['studentHomeworkAnswers', 'studentAnswerList', 'answerList']);
        if (!candidates.length) candidates = answerSources;
        for (const entry of candidates) {
          let raw = firstValue(entry, ['pictureUrl', 'url', 'resourceUrl', 'picUrl', 'audioUrl', 'voiceUrl', 'videoUrl', 'fileUrl']);
          if (!raw) {
            const answerReference = firstValue(entry, ['answer']);
            if (looksLikeFileReference(answerReference)) raw = answerReference;
          }
          if (typeof raw !== 'string') continue;
          for (const value of raw.split(',')) {
            addItem(items, '学生答案', `逐题答案 · 题${resource.orderNum ?? '?'}`, value);
          }
        }
      } catch {}
    }
  }

  for (const entry of collectArrays(cardSources, ['materialRelas'])) {
    const raw = firstValue(entry, ['resourceUrl', 'sourceFileUrl', 'fileUrl', 'url']);
    materialUrls.push(raw);
    addItem(items, '作业材料', `材料 · ${entry.title || '未命名'}`, raw);
  }
  for (const entry of collectArrays(cardSources, ['analysistList'])) {
    const raw = firstValue(entry, ['resourceUrl', 'sourceFileUrl', 'fileUrl', 'url']);
    materialUrls.push(raw);
    addItem(items, '作业答案', `答案/解析 · ${entry.title || '未命名'}`, raw);
  }
  for (const resource of resources) {
    const raw = firstValue(resource, ['resourceUrl', 'url', 'pictureUrl', 'sourceFileUrl', 'fileUrl', 'audioUrl', 'videoUrl']);
    materialUrls.push(raw);
    addItem(items, '作业材料', `题目资源 · 题${resource.orderNum ?? '?'} · ${resource.resTitle || resource.title || '未命名'}`, raw);
  }

  if (includeDirectories) {
    const prefixes = materialDirectoryPrefixes(materialUrls);
    if (prefixes.length) {
      try {
        const credentials = await fetchCredentials(client, false);
        for (const prefix of prefixes) {
          for (const key of await listDirectory(prefix, credentials)) {
            addItem(items, '目录文件', `目录文件 · ${key.slice(key.lastIndexOf('/') + 1)}`, `${OSS_PUBLIC_BASE}${key}`);
          }
        }
      } catch {}
    }
  }

  return {
    homeworkName: responseName(homework, card, homeworkId),
    items: deduplicate(items),
  };
}

async function load(client, payload = {}) {
  const homeworkId = String(payload.homeworkId || '').trim();
  if (!/^\d+$/.test(homeworkId)) throw new Error('作业 ID 必须是数字');
  return await collectItems(client, homeworkId, payload.includeDirectories !== false);
}

async function replace(client, payload = {}) {
  const homeworkId = String(payload.homeworkId || '').trim();
  const requestedKey = safeObjectKey(payload.ossKey);
  if (!/^\d+$/.test(homeworkId)) throw new Error('作业 ID 必须是数字');

  const current = await collectItems(client, homeworkId, true);
  const item = current.items.find((candidate) => candidate.ossKey === requestedKey);
  if (!item) throw new Error('目标文件已不在当前作业中，请刷新后重试');

  const encoded = String(payload.base64 || '').replace(/^data:[^;]+;base64,/, '');
  const content = Buffer.from(encoded, 'base64');
  if (!content.length) throw new Error('替换文件为空');
  if (content.length > MAX_FILE_BYTES) throw new Error('替换文件不能超过 50 MB');
  const upload = validateUpload(content, payload.fileName, requestedKey, payload.contentType);

  const credentials = await fetchCredentials(client, item.category === '学生答案');
  const deleted = await ossRequest({ method: 'DELETE', key: requestedKey, credentials });
  if (![200, 204].includes(deleted.status)) {
    throw new Error(`删除原文件失败 HTTP ${deleted.status}`);
  }
  const uploaded = await ossRequest({
    method: 'PUT',
    key: requestedKey,
    credentials,
    body: content,
    contentType: upload.contentType,
  });
  if (uploaded.status !== 200) {
    const detail = uploaded.body.toString('utf8').replace(/\s+/g, ' ').slice(0, 200);
    throw new Error(`原对象已删除，但上传失败 HTTP ${uploaded.status}${detail ? `: ${detail}` : ''}`);
  }
  const verified = await ossRequest({ method: 'GET', key: requestedKey, credentials });
  if (verified.status !== 200) throw new Error(`上传后源站读取失败 HTTP ${verified.status}`);

  const expectedDigest = crypto.createHash('sha256').update(content).digest('hex');
  const remoteDigest = crypto.createHash('sha256').update(verified.body).digest('hex');
  if (expectedDigest !== remoteDigest) throw new Error('上传后校验不一致，源站内容不是所选文件');

  let publicStatus = null;
  try {
    publicStatus = await check(client, { ossKey: requestedKey, expectedDigest });
  } catch {}
  return {
    item,
    size: verified.body.length,
    digest: expectedDigest,
    publicStatus,
  };
}

function headerValue(headers, name) {
  const target = String(name).toLowerCase();
  const entry = Object.entries(headers || {}).find(([key]) => key.toLowerCase() === target);
  const value = entry?.[1];
  return Array.isArray(value) ? value[0] : (value ?? '');
}

async function check(client, payload = {}) {
  void client;
  const ossKey = safeObjectKey(payload.ossKey);
  const expectedDigest = String(payload.expectedDigest || '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expectedDigest)) throw new Error('缺少有效的 SHA256 校验值');
  const separator = OSS_PUBLIC_BASE.includes('?') ? '&' : '?';
  const response = await netRequest({
    method: 'GET',
    url: `${OSS_PUBLIC_BASE}${ossKey}${separator}oss_toolkit=${Date.now()}`,
    headers: { 'cache-control': 'no-cache' },
  });
  if (response.status !== 200) throw new Error(`公开文件读取失败 HTTP ${response.status}`);
  const digest = crypto.createHash('sha256').update(response.body).digest('hex');
  const intHeader = (name) => {
    const parsed = Number.parseInt(headerValue(response.headers, name), 10);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const age = intHeader('age');
  const cacheTime = intHeader('x-swift-cachetime');
  return {
    matches: digest === expectedDigest,
    size: response.body.length,
    digest,
    age,
    cacheTime,
    remainingSeconds: age !== null && cacheTime !== null ? Math.max(cacheTime - age, 0) : null,
    cacheResult: String(headerValue(response.headers, 'x-cache') || ''),
  };
}

function downloadUrl(payload = {}) {
  return `${OSS_PUBLIC_BASE}${safeObjectKey(payload.ossKey)}?oss_toolkit=${Date.now()}`;
}

module.exports = { load, replace, check, downloadUrl };
