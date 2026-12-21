#!/usr/bin/env node
/**
 * Fetch and prepare the ONNX models for the browser demo (/demo/).
 *
 * The BirdNET+ V3.0 audio model, its labels and the taxonomy are in this
 * repository under models-lfs/ (Git LFS), unchanged from their Zenodo record.
 * The geomodel and BirdBox are pulled from a pinned release and a pinned
 * commit at build time. Everything is verified by SHA-256 and written to
 * _models/dist/ (gitignored). Eleventy copies that folder to /models/ in the
 * built site. Downloads are cached in _models/upstream/, so repeated builds
 * are offline and fast; CI caches the whole _models folder, and so fetches
 * from LFS only when this script changes.
 *
 * Derived files:
 *   v3/labels.json        species table for the V3.0 audio model
 *   v3/names/<lang>.json  localized common names, aligned with labels.json
 *   geo/<model>.onnx      geomodel with its species embedding exposed
 *                         as an extra graph output (weights untouched)
 *   geo/head.bin          the final species layer and the score curve after it:
 *                         int8 weights, then fp32 scale, bias, curve offset,
 *                         floor and cap per species
 *   geo/labels.json       geomodel output index -> V3 label index (joined by BirdNET ID)
 *   birdbox/<model>.spectrogram.onnx, birdbox/<model>.detect.onnx
 *                         the two streaming graphs stored in the BirdBox model:
 *                         audio to spectrogram frames, and frames to the boxes
 *                         of each 3 s window, which takes each window's noise
 *                         floor as an input (weights untouched)
 *   v3/, geo/, birdbox/   each model's license and acceptable use files, as
 *                         published with it, and MODIFICATIONS.txt: what this
 *                         script changed, when, and where its source is
 *                         (manifest: licenses)
 *   manifest.json         sizes and SHA-256 of everything the demo loads
 *
 * Usage: node scripts/fetch-models.mjs [--force]
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, createReadStream, existsSync, openSync, readSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '_models');
const UPSTREAM = join(OUT, 'upstream');
const DIST = join(OUT, 'dist');
const FORCE = process.argv.includes('--force');

// Pinned upstream sources. Bump the release or commit (and the expected hashes) to update.
// BirdNET+ V3.0 model files: audio model and taxonomy (version 3.0.1 of the record). Zenodo
// refuses this script's requests (HTTP 403), so the files are kept in models-lfs/, unchanged.
const ZENODO = { record: '24362980' };
const LFS_DIR = 'models-lfs';
// The geomodel is a release asset; a release can be edited, so the hashes below are what pins it
const GEOMODEL = { repo: 'birdnet-team/geomodel', tag: 'v4.0', commit: 'f7b140f0b8cbb5effa3ef46af412348d9df43247' };
// The repository of the BirdNET+ Taxonomy, for the code license its data license refers to (tag v0.5-Nov2026)
const TAXONOMY_REPO = { repo: 'birdnet-team/birdnet-taxonomy', commit: '575bb55674fc4a14467ceda39a334be0fb6ea59e' };
// This repository and the day the changes this script makes to the models were last revised:
// both are stated in the MODIFICATIONS.txt published with each model
const WEBSITE = 'https://github.com/birdnet-team/birdnet-website';
const MODIFIED = '2026-12-21';
// BirdBox release v2.3.0 (Just-Bird-N); the model is the standalone graph of its docs demo
const BIRDBOX = { repo: 'birdnet-team/BirdBox', commit: '97f2073b327485d36472dc7dc6f12f8ffa45b762' };

const release = (src, name) => `https://github.com/${src.repo}/releases/download/${src.tag}/${encodeURIComponent(name)}`;
const raw = (src, path) => `https://raw.githubusercontent.com/${src.repo}/${src.commit}/${path.split('/').map(encodeURIComponent).join('/')}`;

// The pruned FP16 audio model uses one of the model's three classifier heads: 69 MB instead of 166 MB
const V3_MODEL = 'BirdNET+_V3.0_Global_12K_FP16_pruned.onnx';
const V3_LABELS = 'BirdNET+_V3.0_Global_12K_Labels.csv';
// The INT8 geomodel stores its weights as int8 and computes in float32: 10 MB instead of 38 MB
const GEO_MODEL = 'BirdNET+_Geomodel_V4.0_Global_17K_INT8.onnx';
const GEO_LABELS = 'BirdNET+_Geomodel_V4.0_Global_17K_Labels.txt';
const TAXONOMY_ZIP = 'BirdNET+_Taxonomy_v0.5-Nov2026.zip';
const TAXONOMY_CSV = 'BirdNET+_Taxonomy_v0.5-Nov2026.csv';
const TAXONOMY_LICENSE = 'LICENSE-DATA.md';
// License and acceptable use of the audio model, from the Zenodo record; plain files in models-lfs/
const V3_LICENSES = ['MODEL_LICENSE.txt', 'ACCEPTABLE_USE.txt'];
const BIRDBOX_MODEL = 'Just-Bird-N_fp16.onnx';

const FILES = {
  v3Model: { lfs: true, name: V3_MODEL, sha256: 'feadeccc84feb021aeb9c51ec5288f6f5bd7065fe3773e2d48a69ea8a26b412a' },
  v3Labels: { lfs: true, name: V3_LABELS, sha256: '88d976477fac81127ac8ac4c215c37749d0a6537944112ea606d321317cb7640' },
  geoModel: { url: release(GEOMODEL, GEO_MODEL), name: GEO_MODEL, sha256: '2fb2e30c276dbc67015d1b89e2daf8726525a3bc834ee9d641650846e15b6641' },
  geoLabels: { url: release(GEOMODEL, GEO_LABELS), name: GEO_LABELS, sha256: 'd29ac5169565bc26c89ec406bc969937622f0e41500ef9a40b959a1ec5e83615' },
  taxonomyZip: { lfs: true, name: TAXONOMY_ZIP, sha256: '433f0d19aabdd5c67a26501d05b8826ad23af4c33149771b5d908c7efa7e4fd1' },
  geoLicense: { url: release(GEOMODEL, 'LICENSE-MODELS.md'), name: 'Geomodel_LICENSE-MODELS.md', sha256: 'c61a126ce3b9005b3ec0a74bd921f31214f0bec564f9067305d59e7c007796ca' },
  // The license files name a LICENSE next to them (each repository's code license)
  geoCodeLicense: { url: raw(GEOMODEL, 'LICENSE'), name: 'Geomodel_LICENSE', sha256: '4401f78367c336784ab11c40358b56fe4c42eaaea233578952a1025ee1c47893' },
  taxonomyCodeLicense: { url: raw(TAXONOMY_REPO, 'LICENSE'), name: 'Taxonomy_LICENSE', sha256: '7cc5572eafcd9daa7dbd3dd16855da967e9336d3a7adeea9b0b7046850ea4848' },
  birdboxCodeLicense: { url: raw(BIRDBOX, 'LICENSE'), name: 'BirdBox_LICENSE', sha256: 'e99b0ed0ab9ebd8cf7e8d35339eeeb6eabd3b9aee0c2deafaa0aeeb07e3db531' },
  geoUse: { url: release(GEOMODEL, 'ACCEPTABLE_USE.md'), name: 'Geomodel_ACCEPTABLE_USE.md', sha256: 'acef17f7e6fc94463b2d9e4614d37f38448a332bbdb48e73a4a286941c492272' },
  // The BirdBox weights are Apache-2.0 (NOTICE.md says which license covers what)
  birdboxNotice: { url: raw(BIRDBOX, 'NOTICE.md'), name: 'BirdBox_NOTICE.md', sha256: '1c8497834be9e49d352d0916d5502f7e5ad6d9a6e9bfdf87303e367ea14b476a' },
  birdboxLicense: { url: raw(BIRDBOX, 'LICENSE-APACHE-2.0'), name: 'BirdBox_LICENSE-APACHE-2.0', sha256: '7382b1cf711e7a7c7af9816e0e07b49b91e7149b7c6d347225f98800fcb1f1c2' },
  birdboxModel: { url: raw(BIRDBOX, `docs/models/${BIRDBOX_MODEL}`), name: BIRDBOX_MODEL, sha256: 'a149ee0b571b0f7aa18f650aff316ef67512a08c27dd26d3a064c2663af99b20' },
};

// Species groups in the order the demo lists them (labels column taxon_group). The
// model's non-animal classes (gun, chainsaw, siren, ...) form one group, Sound.
const CLASS_ORDER = ['Aves', 'Amphibia', 'Insecta', 'Arachnida', 'Mammalia', 'Reptilia', 'Actinopterygii', 'Sound'];
const SOUND_GROUPS = new Set(['Anthropogenic', 'Geophony', 'Music']);

// Species name languages shipped with the demo (labels column suffix).
// Columns with poor coverage are left out; missing names fall back to English.
const NAME_LANGS = ['en', 'de', 'es', 'fr', 'it', 'pt', 'pt_PT', 'nl', 'pl', 'ru', 'cs', 'sk', 'sv', 'da', 'no', 'fi',
  'uk', 'tr', 'ja', 'zh-CN', 'ca', 'bg', 'sr', 'hr', 'lt', 'et', 'cy', 'fa'];
const MIN_NAME_COVERAGE = 0.4;

/* ------------------------------------------------------------------ */
/* Downloads                                                           */
/* ------------------------------------------------------------------ */

function sha256File(path) {
  return new Promise((res, rej) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej);
  });
}

const sha256 = buf => createHash('sha256').update(buf).digest('hex');

/** True if the file is a Git LFS pointer: the repository was checked out without its LFS objects. */
function isLfsPointer(path) {
  if (statSync(path).size > 1024) return false;
  const fd = openSync(path, 'r'), head = Buffer.alloc(40);
  try { readSync(fd, head, 0, 40, 0); } finally { closeSync(fd); }
  return head.toString('utf8').startsWith('version https://git-lfs');
}

/**
 * A file kept in models-lfs/. A checkout with LFS has the file itself. One without (the
 * deploy workflow) has a pointer: the file is then pulled from LFS once and copied to
 * _models/upstream/, which CI caches, so later builds need no LFS download.
 */
async function bundled(file) {
  const rel = `${LFS_DIR}/${file.name}`, path = join(ROOT, rel), cached = join(UPSTREAM, file.name);
  if (!existsSync(path)) throw new Error(`${rel} is missing`);
  const check = async p => {
    const got = await sha256File(p);
    if (got !== file.sha256) throw new Error(`${rel}: SHA-256 mismatch (got ${got}, expected ${file.sha256})`);
    return p;
  };
  if (!isLfsPointer(path)) return check(path);
  if (!FORCE && existsSync(cached) && (await sha256File(cached)) === file.sha256) return cached;
  process.stdout.write(`  pulling ${file.name} from Git LFS ... `);
  try {
    execFileSync('git', ['lfs', 'pull', `--include=${rel}`], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (err) {
    console.log('failed');
    throw new Error(`Could not pull ${rel} from Git LFS (is git-lfs installed? run "git lfs install", then "git lfs pull"): ${String(err.stderr || err.message).trim()}`);
  }
  if (isLfsPointer(path)) {
    console.log('failed');
    throw new Error(`${rel} is still a Git LFS pointer after "git lfs pull": Git LFS is not set up for this checkout. Run "git lfs install", then "git lfs pull"`);
  }
  await check(path);
  copyFileSync(path, cached);
  console.log(`${(statSync(path).size / 1048576).toFixed(1)} MB`);
  return cached;
}

async function download(file) {
  if (file.lfs) return bundled(file);
  const dest = join(UPSTREAM, file.name);
  const meta = dest + '.url';
  // Cached copies are only trusted for the same pinned URL (and hash, if known)
  if (!FORCE && existsSync(dest) && existsSync(meta) && readFileSync(meta, 'utf8') === file.url) {
    if (!file.sha256 || (await sha256File(dest)) === file.sha256) return dest;
  }
  for (let attempt = 1; ; attempt++) {
    try {
      process.stdout.write(`  downloading ${file.name} ... `);
      const res = await fetch(file.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (file.sha256 && sha256(buf) !== file.sha256) {
        throw new Error(`SHA-256 mismatch (got ${sha256(buf)}, expected ${file.sha256})`);
      }
      writeFileSync(dest + '.part', buf);
      renameSync(dest + '.part', dest);
      writeFileSync(meta, file.url);
      console.log(`${(buf.length / 1048576).toFixed(1)} MB`);
      return dest;
    } catch (err) {
      console.log(`failed: ${err.message}`);
      if (attempt >= 3) throw new Error(`Could not download ${file.url}: ${err.message}`);
      await new Promise(r => setTimeout(r, 2000 * attempt));
    }
  }
}

/* ------------------------------------------------------------------ */
/* CSV helpers                                                         */
/* ------------------------------------------------------------------ */

function parseCsv(text, delimiter = ',') {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [header, ...data] = rows;
  return data.map(r => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

/* ------------------------------------------------------------------ */
/* Zip reader                                                          */
/* ------------------------------------------------------------------ */

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Files of a zip archive by base name, each checked against its CRC-32.
 * Reads the central directory; archives over 4 GB (zip64) are not supported.
 */
function unzip(path, names) {
  const buf = readFileSync(path);
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error(`${basename(path)}: not a zip archive`);
  const out = {};
  let pos = buf.readUInt32LE(eocd + 16);
  for (let n = buf.readUInt16LE(eocd + 10); n > 0; n--) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error(`${basename(path)}: broken zip directory`);
    const method = buf.readUInt16LE(pos + 10), crc = buf.readUInt32LE(pos + 16), size = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28), local = buf.readUInt32LE(pos + 42);
    const name = basename(buf.toString('utf8', pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32);
    if (!names.includes(name)) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const packed = buf.subarray(start, start + size);
    const data = method === 0 ? Buffer.from(packed) : method === 8 ? inflateRawSync(packed) : null;
    if (!data) throw new Error(`${basename(path)}: ${name} uses an unsupported compression`);
    if (crc32(data) !== crc) throw new Error(`${basename(path)}: ${name} is damaged`);
    out[name] = data;
  }
  for (const name of names) if (!out[name]) throw new Error(`${basename(path)}: no ${name}`);
  return out;
}

/* ------------------------------------------------------------------ */
/* Minimal protobuf reader/writer for ONNX ModelProto surgery          */
/* ------------------------------------------------------------------ */

function readVarint(buf, pos) {
  let result = 0n, shift = 0n;
  for (;;) {
    const b = buf[pos++];
    result |= BigInt(b & 0x7f) << shift;
    if (!(b & 0x80)) return [result, pos];
    shift += 7n;
  }
}

function encodeVarint(value) {
  let v = BigInt(value);
  const out = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return Buffer.from(out);
}

/** Iterate the top-level fields of a protobuf message. */
function* fields(buf, start = 0, end = buf.length) {
  let pos = start;
  while (pos < end) {
    const tagStart = pos;
    let tag;
    [tag, pos] = readVarint(buf, pos);
    const field = Number(tag >> 3n), wire = Number(tag & 7n);
    let valueStart = pos, valueEnd, varint;
    if (wire === 0) { [varint, pos] = readVarint(buf, pos); valueEnd = pos; }
    else if (wire === 1) { pos += 8; valueEnd = pos; }
    else if (wire === 5) { pos += 4; valueEnd = pos; }
    else if (wire === 2) {
      let len;
      [len, pos] = readVarint(buf, pos);
      valueStart = pos;
      pos += Number(len);
      valueEnd = pos;
    } else throw new Error(`Unsupported protobuf wire type ${wire}`);
    yield { field, wire, tagStart, valueStart, valueEnd, end: pos, varint };
  }
}

const str = (buf, f) => buf.toString('utf8', f.valueStart, f.valueEnd);
const lenField = (field, payload) => Buffer.concat([encodeVarint((field << 3) | 2), encodeVarint(payload.length), payload]);
const varintField = (field, value) => Buffer.concat([encodeVarint(field << 3), encodeVarint(value)]);

function parseNode(buf, f) {
  const node = { inputs: [], outputs: [], op: '' };
  for (const g of fields(buf, f.valueStart, f.valueEnd)) {
    if (g.field === 1) node.inputs.push(str(buf, g));
    else if (g.field === 2) node.outputs.push(str(buf, g));
    else if (g.field === 4) node.op = str(buf, g);
  }
  return node;
}

function parseTensor(buf, f) {
  const t = { dims: [], dataType: 0, name: '', raw: null };
  for (const g of fields(buf, f.valueStart, f.valueEnd)) {
    if (g.field === 1) {
      if (g.wire === 0) t.dims.push(Number(g.varint));
      else for (let p = g.valueStart; p < g.valueEnd;) { const [v, n] = readVarint(buf, p); t.dims.push(Number(v)); p = n; }
    } else if (g.field === 2) t.dataType = Number(g.varint);
    else if (g.field === 8) t.name = str(buf, g);
    else if (g.field === 9) t.raw = buf.subarray(g.valueStart, g.valueEnd);
  }
  return t;
}

/**
 * Expose the input of the final species layer as an additional graph output, and
 * return that layer and the score curve after it. Running the patched graph yields
 * the original scores plus an embedding per location, from which any single species
 * can be scored cheaply in JS (scoreCells in geo-service.js).
 *
 * The end of the V4.0 graph, per species:
 *   logit = Gemm(embedding, W, bias)          W = int8 weights x scale (DequantizeLinear)
 *   z     = offset - slope * softplus(-logit)
 *   score = sigmoid(min(max(z, floor), cap))
 */
function patchGeomodel(model) {
  const graphField = [...fields(model)].find(f => f.field === 7);
  if (!graphField) throw new Error('Geomodel: no graph in ModelProto');
  const graph = model.subarray(graphField.valueStart, graphField.valueEnd);
  const nodes = [], tensors = new Map();
  for (const f of fields(graph)) {
    if (f.field === 1) nodes.push({ ...parseNode(graph, f), field: f });
    else if (f.field === 5) { const t = parseTensor(graph, f); tensors.set(t.name, t); }
  }
  const producer = new Map(nodes.flatMap(n => n.outputs.map(o => [o, n])));
  // The node of type `op` that makes tensor `name`
  const made = (name, op) => {
    const n = producer.get(name);
    if (n?.op !== op) throw new Error(`Geomodel: expected ${op} to produce ${name}, found ${n?.op || 'no node'}`);
    return n;
  };
  const FLOAT = 1, INT8 = 3;
  // A float32 initializer with one value per species, or the single value of a Constant node
  const floats = (name, count) => {
    let t = tensors.get(name);
    if (!t && producer.get(name)?.op === 'Constant') {
      const { field } = producer.get(name);
      for (const a of fields(graph, field.valueStart, field.valueEnd)) {
        if (a.field !== 5) continue;   // AttributeProto, field 5 = t (a tensor)
        const v = [...fields(graph, a.valueStart, a.valueEnd)].find(x => x.field === 5);
        if (v) t = parseTensor(graph, v);
      }
    }
    if (!t?.raw || t.dataType !== FLOAT || t.raw.length !== count * 4) throw new Error(`Geomodel: ${name} is not ${count} float32 value(s)`);
    return t.raw;
  };

  const sigmoid = nodes.filter(n => n.op === 'Sigmoid');
  if (sigmoid.length !== 1) throw new Error(`Geomodel: expected one Sigmoid, found ${sigmoid.length}`);
  const min = made(sigmoid[0].inputs[0], 'Min'), max = made(min.inputs[0], 'Max'), sub = made(max.inputs[0], 'Sub');
  const mul = made(sub.inputs[1], 'Mul'), softplus = made(mul.inputs[0], 'Softplus'), neg = made(softplus.inputs[0], 'Neg');
  const gemm = made(neg.inputs[0], 'Gemm');
  const [featureName, weightName, biasName] = gemm.inputs;
  const [quantName, scaleName, zeroName] = made(weightName, 'DequantizeLinear').inputs;
  const W = tensors.get(quantName), zero = tensors.get(zeroName);
  if (!W?.raw || W.dataType !== INT8 || W.dims.length !== 2) throw new Error('Geomodel: unexpected head weight layout');
  const [numSpecies, featureDim] = W.dims;
  if (W.raw.length !== numSpecies * featureDim || W.raw.length % 4) throw new Error('Geomodel: unexpected head weight size');
  // One scale per species (the weight's rows; floats() checks the count); the demo assumes zero points of 0
  if (!zero?.raw || zero.raw.length !== numSpecies || zero.raw.some(z => z !== 0)) throw new Error('Geomodel: head weights have nonzero zero points');
  const head = Buffer.concat([
    W.raw, floats(scaleName, numSpecies), floats(biasName, numSpecies),
    floats(sub.inputs[0], numSpecies), floats(max.inputs[1], numSpecies), floats(min.inputs[1], numSpecies),
  ]);
  const curveSlope = floats(mul.inputs[1], 1).readFloatLE(0);
  const patched = addGraphOutput(model, featureName, FLOAT, ['batch', featureDim]);
  return { model: patched, featureName, numSpecies, featureDim, head, curveSlope };
}

/**
 * Declare an existing top-level tensor of the graph as an additional output.
 * dims entries are symbolic names (string) or fixed sizes (number).
 */
function addGraphOutput(model, name, elemType, dims) {
  const graphField = [...fields(model)].find(f => f.field === 7);
  if (!graphField) throw new Error('No graph in ModelProto');
  const graph = model.subarray(graphField.valueStart, graphField.valueEnd);
  const produced = new Set(), outputs = [];
  for (const f of fields(graph)) {
    if (f.field === 1) parseNode(graph, f).outputs.forEach(o => produced.add(o));
    else if (f.field === 12) {
      for (const g of fields(graph, f.valueStart, f.valueEnd)) if (g.field === 1) outputs.push(str(graph, g));
    }
  }
  if (outputs.includes(name)) return model;
  if (!produced.has(name)) throw new Error(`No top-level tensor named ${name}`);

  // ValueInfoProto { name, type: TypeProto { tensor_type { elem_type, shape { dim... } } } }
  const shape = Buffer.concat(dims.map(d => lenField(1, typeof d === 'string' ? lenField(2, Buffer.from(d)) : varintField(1, d))));
  const tensorType = Buffer.concat([varintField(1, elemType), lenField(2, shape)]);
  const valueInfo = Buffer.concat([lenField(1, Buffer.from(name)), lenField(2, lenField(1, tensorType))]);
  const newGraph = Buffer.concat([graph, lenField(12, valueInfo)]);
  return Buffer.concat([
    model.subarray(0, graphField.tagStart),
    lenField(7, newGraph),
    model.subarray(graphField.end),
  ]);
}

/** Nodes (with their bytes) and initializers of a GraphProto. */
function parseGraph(buf) {
  const nodes = [], inits = new Map();
  for (const f of fields(buf)) {
    if (f.field === 1) nodes.push({ ...parseNode(buf, f), record: buf.subarray(f.tagStart, f.end) });
    else if (f.field === 5) inits.set(parseTensor(buf, f).name, buf.subarray(f.tagStart, f.end));
  }
  return { nodes, inits, producers: new Map(nodes.flatMap(n => n.outputs.map(o => [o, n]))) };
}

/** The nodes `roots` depend on, and the tensors they read that no node produces (or that are in `stop`). */
function ancestors(graph, roots, stop = new Set()) {
  const nodes = new Set(), leaves = new Set(), seen = new Set(), todo = [...roots];
  while (todo.length) {
    const name = todo.pop();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const node = stop.has(name) ? null : graph.producers.get(name);
    if (!node) { leaves.add(name); continue; }
    nodes.add(node);
    todo.push(...node.inputs);
  }
  return { nodes, leaves };
}

/** The model's metadata_props as an object. */
function modelMetadata(model) {
  const out = {};
  for (const f of fields(model)) {
    if (f.field !== 14) continue;
    let key = null, value = '';
    for (const g of fields(model, f.valueStart, f.valueEnd)) {
      if (g.field === 1) key = str(model, g);
      else if (g.field === 2) value = str(model, g);
    }
    if (key != null) out[key] = value;
  }
  return out;
}

/**
 * stream_detect with each window's noise floor as an input, so the page computes it
 * (RollingFloor in birdbox-stream.js) and the network needs only the windows' own
 * frames. The same as floorCut in BirdBox's docs/javascripts/demo/onnx-graph.js: the
 * floor, (n_mels, windows, 1), is the interpolated percentile the graph takes from the
 * sorted frames of the floor window (TopK), and enters the image as the input of the
 * first Transpose after the TopK. The nodes only the floor needs go, and with them the
 * inputs only they read (sound). An Identity node gives the input its name, `floor`.
 *
 * @returns the function, cut; null if it has no single TopK leading to a Transpose
 */
function floorCut(fn) {
  const consumers = new Map();
  for (const n of fn.nodes) for (const t of n.inputs) (consumers.get(t) || consumers.set(t, []).get(t)).push(n);
  const graph = { producers: new Map(fn.nodes.flatMap(n => n.outputs.map(o => [o, n]))) };
  // The floor's TopK reads the spectrogram before the network. TopK nodes of the network
  // itself (a DETR's query selection) come after its first Conv.
  const network = new Set(['Conv', 'Loop']);
  const topk = fn.nodes.filter(n => n.op === 'TopK'
    && ![...ancestors(graph, n.inputs).nodes].some(a => network.has(a.op)));
  if (topk.length !== 1) return null;
  let cut = null;
  const seen = new Set(), queue = [topk[0]];
  while (queue.length && !cut) {
    for (const t of queue.shift().outputs) {
      for (const n of consumers.get(t) || []) {
        if (seen.has(n)) continue;
        seen.add(n);
        if (n.op === 'Transpose') { cut = n.inputs[0]; break; }
        queue.push(n);
      }
      if (cut) break;
    }
  }
  if (!cut) return null;
  const { nodes, leaves } = ancestors(graph, fn.outputs, new Set([cut]));
  if (nodes.has(topk[0])) return null;   // the floor is still computed somewhere else
  const identity = Buffer.concat([lenField(1, Buffer.from('floor')), lenField(2, Buffer.from(cut)), lenField(4, Buffer.from('Identity'))]);
  return {
    ...fn,
    nodes: [{ op: 'Identity', inputs: ['floor'], outputs: [cut], record: lenField(1, identity) }, ...fn.nodes.filter(n => nodes.has(n))],
    inputs: [...fn.inputs.filter(t => leaves.has(t)), 'floor'],
  };
}

/**
 * The streaming graphs of a BirdBox model with a rolling noise floor, as two
 * models the demo runs in turn (birdbox-stream.js):
 *
 *   spectrogram(audio) -> db (n_mels, frames), sound (frames)
 *   detect(db, first_frame, times, conf, floor) -> raw, the boxes of the windows
 *       starting at `times`, before window fusion, with their floors from the page
 *       (floorCut)
 *
 * BirdBox's export stores them in the model as ONNX functions (domain
 * birdbox.stream). Their other inputs are tensors of the model: weights of its
 * segment Loop body, and the DFT kernel its graph builds. Those become
 * initializers and leading nodes here. A window's rows equal those of the whole
 * graph, so the demo can show boxes a few seconds of audio at a time, and while
 * a recording is still in progress.
 */
function streamGraphs(model) {
  const functions = new Map();
  for (const f of fields(model)) {
    if (f.field !== 25) continue;   // FunctionProto: name 1, input 4, output 5, node 7, domain 10
    const fn = { name: '', domain: '', inputs: [], outputs: [], nodes: [] };
    for (const g of fields(model, f.valueStart, f.valueEnd)) {
      if (g.field === 1) fn.name = str(model, g);
      else if (g.field === 10) fn.domain = str(model, g);
      else if (g.field === 4) fn.inputs.push(str(model, g));
      else if (g.field === 5) fn.outputs.push(str(model, g));
      else if (g.field === 7) fn.nodes.push({ ...parseNode(model, g), record: lenField(1, model.subarray(g.valueStart, g.valueEnd)) });
    }
    if (fn.domain === 'birdbox.stream') functions.set(fn.name, fn);
  }
  const spectrogram = functions.get('stream_spectrogram'), detect = functions.get('stream_detect');
  if (!spectrogram || !detect) throw new Error('BirdBox: the model has no streaming graphs');

  const graphField = [...fields(model)].find(f => f.field === 7);
  if (!graphField) throw new Error('No graph in ModelProto');
  const graphBytes = model.subarray(graphField.valueStart, graphField.valueEnd), top = parseGraph(graphBytes);
  const loopField = [...fields(graphBytes)].find(f => f.field === 1 && parseNode(graphBytes, f).op === 'Loop');
  if (!loopField) throw new Error('BirdBox: no segment Loop');
  let body = null;
  for (const a of fields(graphBytes, loopField.valueStart, loopField.valueEnd)) {
    if (a.field !== 5) continue;   // AttributeProto, field 6 = graph
    const g = [...fields(graphBytes, a.valueStart, a.valueEnd)].find(x => x.field === 6);
    if (g) body = parseGraph(graphBytes.subarray(g.valueStart, g.valueEnd));
  }
  if (!body) throw new Error('BirdBox: the segment Loop has no body');

  // ValueInfoProto { name, type { tensor_type { elem_type, shape } } }; without dims the shape stays open
  const ELEM = { float32: 1, int64: 7, bool: 9 };
  const valueInfo = (name, type, dims) => {
    if (!type) return lenField(1, Buffer.from(name));
    const shape = dims ? [lenField(2, Buffer.concat(dims.map(d => lenField(1, varintField(1, d)))))] : [];
    return Buffer.concat([lenField(1, Buffer.from(name)), lenField(2, lenField(1, Buffer.concat([varintField(1, ELEM[type]), ...shape])))]);
  };
  const build = (fn, types) => {
    const weights = fn.inputs.filter(name => body.inits.has(name));
    const outer = fn.inputs.filter(name => !body.inits.has(name) && (top.producers.has(name) || top.inits.has(name)));
    const prelude = ancestors(top, outer);
    const inputs = fn.inputs.filter(name => !weights.includes(name) && !outer.includes(name));
    const unknown = inputs.filter(name => !types[name]);
    if (unknown.length) throw new Error(`BirdBox: ${fn.name} reads ${unknown.join(', ')}, which the model does not have`);
    const graph = Buffer.concat([
      ...top.nodes.filter(n => prelude.nodes.has(n)).map(n => n.record),
      ...fn.nodes.map(n => n.record),
      lenField(2, Buffer.from(fn.name)),
      ...weights.map(name => body.inits.get(name)),
      ...[...prelude.leaves].filter(name => top.inits.has(name)).map(name => top.inits.get(name)),
      ...inputs.map(name => lenField(11, valueInfo(name, ...types[name]))),
      ...fn.outputs.map(name => lenField(12, valueInfo(name))),
    ]);
    return Buffer.concat([model.subarray(0, graphField.tagStart), lenField(7, graph), model.subarray(graphField.end)]);
  };
  const floored = floorCut(detect);
  if (!floored) throw new Error('BirdBox: stream_detect could not be cut at the noise floor (floorCut)');
  return {
    spectrogram: build(spectrogram, { audio: ['float32'] }),
    detect: build(floored, { db: ['float32'], first_frame: ['int64', []], times: ['float32'], conf: ['float32'], floor: ['float32'] }),
  };
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

function writeIfChanged(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (existsSync(path) && statSync(path).size === buf.length && sha256(readFileSync(path)) === sha256(buf)) return;
  writeFileSync(path, buf);
}

function entry(relPath) {
  const buf = readFileSync(join(DIST, relPath));
  return { path: relPath, size: buf.length, sha256: sha256(buf) };
}

async function main() {
  console.log('Preparing demo models (_models/dist)');
  mkdirSync(UPSTREAM, { recursive: true });
  const paths = {};
  for (const [key, file] of Object.entries(FILES)) paths[key] = await download(file);
  // Downloads of earlier model versions would ride along in the build cache
  const current = new Set(Object.values(FILES).flatMap(f => [f.name, `${f.name}.url`]));
  for (const name of readdirSync(UPSTREAM)) if (!current.has(name)) rmSync(join(UPSTREAM, name));

  // --- V3.0 audio model + labels ---------------------------------------
  const labels = parseCsv(readFileSync(paths.v3Labels, 'utf8'));
  labels.forEach((l, i) => { if (+l.ix !== i) throw new Error(`V3 labels: ix ${l.ix} at row ${i}`); });
  const groupOf = l => (SOUND_GROUPS.has(l.taxon_group) ? 'Sound' : l.taxon_group);
  const present = new Set(labels.map(groupOf));
  const classes = [...CLASS_ORDER.filter(c => present.has(c)), ...[...present].filter(c => !CLASS_ORDER.includes(c)).sort()];
  const taxonomyFiles = unzip(paths.taxonomyZip, [TAXONOMY_CSV, TAXONOMY_LICENSE]);
  const taxonomy = new Map(parseCsv(taxonomyFiles[TAXONOMY_CSV].toString('utf8')).map(r => [r.birdnet_id, r]));
  const v3Species = labels.map(l => {
    const tax = taxonomy.get(l.birdnet_id) || {};
    // [scientific name, English common name, class index, Xeno-canto name, eBird code]
    return [l.scientific_name, l.common_name || l.scientific_name, classes.indexOf(groupOf(l)), tax.xc_name || '', l.ebird_code];
  });

  // --- Geomodel ----------------------------------------------------------
  // Its classes join to the audio model's by BirdNET ID. Each model has species the other lacks.
  const geoLabels = readFileSync(paths.geoLabels, 'utf8').split(/\r?\n/).filter(Boolean).map(line => line.split('\t'));
  const v3Index = new Map(labels.map((l, i) => [l.birdnet_id, i]));
  const geoToV3 = geoLabels.map(([id]) => v3Index.get(id) ?? -1);
  const v3ToGeo = new Array(labels.length).fill(-1);
  geoToV3.forEach((v, g) => { if (v >= 0) v3ToGeo[v] = g; });

  const patched = patchGeomodel(readFileSync(paths.geoModel));
  if (patched.numSpecies !== geoLabels.length) throw new Error('Geomodel: label count does not match head size');

  writeIfChanged(join(DIST, 'v3', V3_MODEL), readFileSync(paths.v3Model));
  writeIfChanged(join(DIST, 'v3', 'labels.json'), JSON.stringify({ classes, species: v3Species, geoIndex: v3ToGeo }));
  // Offline fallback for species details when the taxonomy API is not reachable
  // (it is same-origin only on birdnet.cornell.edu): [iNat ID, Wikipedia (en), photo author, license, source].
  // The taxonomy CSV has no Wikipedia links, so that field stays empty.
  writeIfChanged(join(DIST, 'v3', 'info.json'), JSON.stringify(labels.map(l => {
    const tax = taxonomy.get(l.birdnet_id) || {};
    return [+l.inat_id || 0, '', tax.image_author || '', tax.image_license || '', tax.image_source || ''];
  })));
  const names = {};
  for (const lang of NAME_LANGS) {
    if (lang === 'en') continue;   // English is the base list itself
    const column = `common_name_${lang}`;
    let found = 0;
    const list = labels.map(l => {
      const name = l[column] || '';
      if (name) found++;
      return name;
    });
    if (found / labels.length < MIN_NAME_COVERAGE) continue;
    writeIfChanged(join(DIST, 'v3', 'names', `${lang}.json`), JSON.stringify(list));
    names[lang] = { coverage: +(found / labels.length).toFixed(3) };
  }

  writeIfChanged(join(DIST, 'geo', GEO_MODEL), patched.model);
  writeIfChanged(join(DIST, 'geo', 'head.bin'), patched.head);
  writeIfChanged(join(DIST, 'geo', 'labels.json'), JSON.stringify({
    species: geoLabels.map(([id, sci, com]) => [sci, com || sci, id]),
    v3Index: geoToV3,
  }));

  // The demo runs BirdBox as a stream and merges the boxes of the windows itself
  // (birdbox-fusion.js), so both sliders update without another run.
  const birdbox = readFileSync(paths.birdboxModel), birdboxMeta = modelMetadata(birdbox), stream = streamGraphs(birdbox);
  const floorWindow = +birdboxMeta.floor_window_seconds, frameOrigin = +birdboxMeta.frame_origin;
  if (!(floorWindow > 0) || !Number.isInteger(frameOrigin)) throw new Error('BirdBox: the model has no rolling noise floor');
  const birdboxName = BIRDBOX_MODEL.replace(/\.onnx$/, '');
  writeIfChanged(join(DIST, 'birdbox', `${birdboxName}.spectrogram.onnx`), stream.spectrogram);
  writeIfChanged(join(DIST, 'birdbox', `${birdboxName}.detect.onnx`), stream.detect);

  // --- Licenses -------------------------------------------------------------
  // Each model is published with its license and acceptable use files next to it
  // MODIFICATIONS.txt says what this script changed in the files next to it, when, and where the source is
  const script = `${WEBSITE}/blob/main/scripts/fetch-models.mjs`;
  const note = lines => [...lines, '', `Date of these changes: ${MODIFIED}.`, 'The source code that makes them is scripts/fetch-models.mjs of the BirdNET website:', script, `(repository: ${WEBSITE}).`, ''].join('\n');
  const licenses = {
    v3: [
      ...V3_LICENSES.map(name => [name, readFileSync(join(ROOT, LFS_DIR, name))]),
      [`taxonomy/${TAXONOMY_LICENSE}`, taxonomyFiles[TAXONOMY_LICENSE]],
      ['taxonomy/LICENSE', readFileSync(paths.taxonomyCodeLicense)],
      ['MODIFICATIONS.txt', note([
        'BirdNET+ V3.0 audio model: files in this folder',
        '',
        `${V3_MODEL} is the unchanged file of the Zenodo record`,
        `https://zenodo.org/records/${ZENODO.record} (SHA-256 ${FILES.v3Model.sha256}).`,
        'Its license is MODEL_LICENSE.txt, its acceptable use policy ACCEPTABLE_USE.txt.',
        '',
        'The BirdNET website made these files from other files; they are not part of the model release:',
        `- labels.json: the species table, from ${V3_LABELS} of the same record and from the`,
        '  BirdNET+ Taxonomy (Xeno-canto names), with the index of each species in the geomodel.',
        '- names/<language>.json: common names per language, from the same labels file.',
        '- info.json: iNaturalist ID, Wikipedia link and photo credit per species, from the BirdNET+ Taxonomy.',
        '',
        `Credit: BirdNET+ Taxonomy ${TAXONOMY_CSV.match(/v[\w.-]+(?=\.csv)/)[0]}, by the BirdNET Team,`,
        'https://github.com/birdnet-team/birdnet-taxonomy, licensed under CC BY-SA 4.0',
        '(https://creativecommons.org/licenses/by-sa/4.0/); see taxonomy/LICENSE-DATA.md.',
        'Changes to the taxonomy data: only the columns named above are kept, for the species of the audio',
        'model, as JSON arrays. labels.json and info.json are distributed under the same license, CC BY-SA 4.0.',
        'Photos are not included; each keeps its own license, as stated in the taxonomy.',
      ])],
    ],
    geo: [
      ['LICENSE-MODELS.md', readFileSync(paths.geoLicense)], ['ACCEPTABLE_USE.md', readFileSync(paths.geoUse)], ['LICENSE', readFileSync(paths.geoCodeLicense)],
      ['MODIFICATIONS.txt', note([
        'BirdNET+ Geomodel V4.0: files in this folder',
        '',
        `${GEO_MODEL} in this folder is a MODIFIED copy of the file of that name in the release`,
        `https://github.com/${GEOMODEL.repo}/releases/tag/${GEOMODEL.tag} (original SHA-256 ${FILES.geoModel.sha256}).`,
        'Changed by the BirdNET website: the input of the final species layer, a tensor that the graph already',
        `computes (${patched.featureName}), is declared as a second graph output.`,
        'No weight and no node is changed; the output "probabilities" is the same as that of the original file.',
        '',
        'The BirdNET website made these files from the release; they are not part of it:',
        '- head.bin: a copy of the final species layer (int8 weights, scale, bias) and of the score curve',
        '  after it (offset, floor and cap per species), taken unchanged from the model file.',
        `- labels.json: the species of ${GEO_LABELS}, with the index of each in the audio model.`,
        '',
        'License: LICENSE-MODELS.md (Apache License 2.0). Acceptable use policy: ACCEPTABLE_USE.md.',
      ])],
    ],
    birdbox: [
      ['NOTICE.md', readFileSync(paths.birdboxNotice)], ['LICENSE-APACHE-2.0', readFileSync(paths.birdboxLicense)], ['LICENSE', readFileSync(paths.birdboxCodeLicense)],
      ['MODIFICATIONS.txt', note([
        'BirdBox Just-Bird-N: files in this folder',
        '',
        `${birdboxName}.spectrogram.onnx and ${birdboxName}.detect.onnx are MODIFIED versions of ${BIRDBOX_MODEL}`,
        `of BirdBox, https://github.com/${BIRDBOX.repo}/tree/${BIRDBOX.commit}/docs/models`,
        `(original SHA-256 ${FILES.birdboxModel.sha256}).`,
        'Changed by the BirdNET website: the two streaming graphs that the original stores as ONNX functions',
        '(stream_spectrogram, stream_detect) are written out as two models. In the detect model, the noise floor',
        'of each window is an input (named "floor") that the page computes, and the nodes that only computed the',
        'floor are removed. No weight is changed.',
        '',
        'License: the BirdBox model weights, these modified versions included, are licensed under the',
        'Apache License 2.0 (LICENSE-APACHE-2.0). NOTICE.md says which license covers what.',
        `Source: BirdBox, https://github.com/${BIRDBOX.repo} (commit ${BIRDBOX.commit}),`,
        'and the script named below, which makes the modified versions from the original file.',
      ])],
    ],
  };
  for (const [dir, files] of Object.entries(licenses)) {
    for (const [name, data] of files) writeIfChanged(join(DIST, dir, name), data);
    licenses[dir] = files.map(([name]) => entry(`${dir}/${name}`));
  }

  // --- Manifest -----------------------------------------------------------
  const manifest = {
    sources: {
      zenodo: `https://zenodo.org/records/${ZENODO.record}`,
      geomodel: `https://github.com/${GEOMODEL.repo}/releases/tag/${GEOMODEL.tag}`,
      birdbox: `https://github.com/${BIRDBOX.repo}/tree/${BIRDBOX.commit}/docs/models`,
    },
    v3: {
      name: 'BirdNET+ V3.0 Global 12K (FP16, pruned)',
      version: '3.0',
      sampleRate: 32000,
      species: labels.length,
      sounds: labels.filter(l => groupOf(l) === 'Sound').length,
      classes,
      model: entry(`v3/${V3_MODEL}`),
      labels: entry('v3/labels.json'),
      info: entry('v3/info.json'),
      names: Object.fromEntries(Object.entries(names).map(([lang, info]) => [lang, { ...entry(`v3/names/${lang}.json`), ...info }])),
      input: 'input',
      output: 'predictions',
      license: 'Apache-2.0',
      licenses: licenses.v3,
    },
    geo: {
      name: 'BirdNET+ Geomodel V4.0 Global 17K (INT8)',
      version: '4.0',
      species: geoLabels.length,
      shared: geoToV3.filter(v => v >= 0).length,   // species the audio model has too
      model: entry(`geo/${GEO_MODEL}`),
      head: { ...entry('geo/head.bin'), featureDim: patched.featureDim, numSpecies: patched.numSpecies, weights: 'int8', curveSlope: patched.curveSlope },
      labels: entry('geo/labels.json'),
      input: 'input',
      output: 'probabilities',
      features: patched.featureName,
      defaultThreshold: 0.1,   // the line the release recommends
      license: 'Apache-2.0',
      licenses: licenses.geo,
    },
    birdbox: {
      name: 'BirdBox Just-Bird-N (FP16)',
      sampleRate: 32000,
      model: entry(`birdbox/${birdboxName}.detect.onnx`),
      spectrogram: entry(`birdbox/${birdboxName}.spectrogram.onnx`),
      classNames: { 0: 'bird' },
      merge: 'fusion',
      defaultConf: 0.42,   // the model's own threshold (BirdBox 2.3.0)
      defaultPhraseGap: 0.05,
      clipSeconds: 3,
      clipHopSeconds: 1.5,
      floorWindowSeconds: floorWindow,
      frameOrigin,
      license: 'Apache-2.0',
      licenses: licenses.birdbox,
    },
  };
  writeIfChanged(join(DIST, 'manifest.json'), JSON.stringify(manifest, null, 2));

  // Remove stale derived files from earlier model versions
  for (const dir of ['v3', 'geo', 'birdbox']) {
    const keep = new Set(Object.values(manifest[dir]).flatMap(v => v && typeof v === 'object' ? (v.path ? [v.path] : Object.values(v).map(x => x?.path)) : []).filter(Boolean));
    const walk = rel => readdirSync(join(DIST, rel), { withFileTypes: true }).forEach(d => {
      const p = `${rel}/${d.name}`;
      if (d.isDirectory()) walk(p);
      else if (!keep.has(p)) rmSync(join(DIST, p));
    });
    walk(dir);
  }
  const total = Object.values(manifest).reduce((s, m) => s + (m.model?.size || 0), 0);
  console.log(`Demo models ready: ${(total / 1048576).toFixed(1)} MB of ONNX models, ${Object.keys(names).length + 1} name languages`);
}

main().catch(err => {
  console.error(`\nfetch-models: ${err.message}`);
  process.exit(1);
});
