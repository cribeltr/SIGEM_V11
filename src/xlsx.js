/**
 * SIGEM · Lectura/escritura mínima de XLSX, sin dependencias de red.
 *
 *  - parse(bytes)  -> { sheets: { nombre: { rows: [[celdas...]] } }, order: [] }
 *  - build(sheets) -> Uint8Array (.xlsx con entradas ZIP «stored», sin comprimir)
 *
 * Para leer el maestro hace falta INFLATE (las celdas vienen deflactadas):
 *   · En Node se usa zlib.inflateRawSync.
 *   · En navegador (build de un HTML) se usa «tiny-inflate» incluido aquí.
 * Para escribir se usan entradas ZIP método 0 (stored) con CRC32, válidas en
 * cualquier lector de hojas de cálculo, evitando implementar DEFLATE.
 */
;(function (root, factory) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.SIGEM = root.SIGEM || {};
    root.SIGEM.Xlsx = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------- tiny-inflate (Joergen Ibsen / Devon Govett, MIT) -------
  function Tree() { this.table = new Uint16Array(16); this.trans = new Uint16Array(288); }
  function Data(source, dest) {
    this.s = source; this.i = 0; this.t = 0; this.bitcount = 0;
    this.dest = dest; this.destLen = 0; this.ltree = new Tree(); this.dtree = new Tree();
  }
  var sltree = new Tree(), sdtree = new Tree();
  var length_bits = new Uint8Array(30), length_base = new Uint16Array(30);
  var dist_bits = new Uint8Array(30), dist_base = new Uint16Array(30);
  var clcidx = new Uint8Array([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
  var code_tree = new Tree(), lengths = new Uint8Array(288 + 32), offs = new Uint16Array(16);

  function build_bits_base(bits, base, delta, first) {
    var i, sum;
    for (i = 0; i < delta; ++i) bits[i] = 0;
    for (i = 0; i < 30 - delta; ++i) bits[i + delta] = i / delta | 0;
    for (sum = first, i = 0; i < 30; ++i) { base[i] = sum; sum += 1 << bits[i]; }
  }
  function build_fixed_trees(lt, dt) {
    var i;
    for (i = 0; i < 7; ++i) lt.table[i] = 0;
    lt.table[7] = 24; lt.table[8] = 152; lt.table[9] = 112;
    for (i = 0; i < 24; ++i) lt.trans[i] = 256 + i;
    for (i = 0; i < 144; ++i) lt.trans[24 + i] = i;
    for (i = 0; i < 8; ++i) lt.trans[24 + 144 + i] = 280 + i;
    for (i = 0; i < 112; ++i) lt.trans[24 + 144 + 8 + i] = 144 + i;
    for (i = 0; i < 5; ++i) dt.table[i] = 0;
    dt.table[5] = 32;
    for (i = 0; i < 32; ++i) dt.trans[i] = i;
  }
  function build_tree(t, lens, off, num) {
    var i, sum;
    for (i = 0; i < 16; ++i) t.table[i] = 0;
    for (i = 0; i < num; ++i) t.table[lens[off + i]]++;
    t.table[0] = 0;
    for (sum = 0, i = 0; i < 16; ++i) { offs[i] = sum; sum += t.table[i]; }
    for (i = 0; i < num; ++i) if (lens[off + i]) t.trans[offs[lens[off + i]]++] = i;
  }
  function getbit(d) {
    if (!d.bitcount--) { d.t = d.s[d.i++]; d.bitcount = 7; }
    var bit = d.t & 1; d.t >>>= 1; return bit;
  }
  function read_bits(d, num, base) {
    if (!num) return base;
    while (d.bitcount < 24) { d.t |= d.s[d.i++] << d.bitcount; d.bitcount += 8; }
    var val = d.t & (0xffff >>> (16 - num));
    d.t >>>= num; d.bitcount -= num; return val + base;
  }
  function decode_symbol(d, t) {
    while (d.bitcount < 24) { d.t |= d.s[d.i++] << d.bitcount; d.bitcount += 8; }
    var sum = 0, cur = 0, len = 0, tag = d.t;
    do { cur = 2 * cur + (tag & 1); tag >>>= 1; ++len; sum += t.table[len]; cur -= t.table[len]; } while (cur >= 0);
    d.t = tag; d.bitcount -= len; return t.trans[sum + cur];
  }
  function decode_trees(d, lt, dt) {
    var hlit, hdist, hclen, i, num, length;
    hlit = read_bits(d, 5, 257); hdist = read_bits(d, 5, 1); hclen = read_bits(d, 4, 4);
    for (i = 0; i < 19; ++i) lengths[i] = 0;
    for (i = 0; i < hclen; ++i) lengths[clcidx[i]] = read_bits(d, 3, 0);
    build_tree(code_tree, lengths, 0, 19);
    for (num = 0; num < hlit + hdist;) {
      var sym = decode_symbol(d, code_tree);
      switch (sym) {
        case 16: var prev = lengths[num - 1]; for (length = read_bits(d, 2, 3); length; --length) lengths[num++] = prev; break;
        case 17: for (length = read_bits(d, 3, 3); length; --length) lengths[num++] = 0; break;
        case 18: for (length = read_bits(d, 7, 11); length; --length) lengths[num++] = 0; break;
        default: lengths[num++] = sym; break;
      }
    }
    build_tree(lt, lengths, 0, hlit);
    build_tree(dt, lengths, hlit, hdist);
  }
  function inflate_block(d, lt, dt) {
    while (1) {
      var sym = decode_symbol(d, lt);
      if (sym === 256) return;
      if (sym < 256) { d.dest[d.destLen++] = sym; }
      else {
        var length, dist, off, i;
        sym -= 257;
        length = read_bits(d, length_bits[sym], length_base[sym]);
        dist = decode_symbol(d, dt);
        off = d.destLen - read_bits(d, dist_bits[dist], dist_base[dist]);
        for (i = off; i < off + length; ++i) d.dest[d.destLen++] = d.dest[i];
      }
    }
  }
  function inflate_uncompressed(d) {
    var length, invlength;
    while (d.bitcount > 8) { d.i--; d.bitcount -= 8; }
    length = d.s[d.i + 1]; length = 256 * length + d.s[d.i];
    invlength = d.s[d.i + 3]; invlength = 256 * invlength + d.s[d.i + 2];
    if (length !== (~invlength & 0x0000ffff)) throw new Error('inflate: bloque stored corrupto');
    d.i += 4;
    for (var i = length; i; --i) d.dest[d.destLen++] = d.s[d.i++];
    d.bitcount = 0;
  }
  function tinfUncompress(source, dest) {
    var d = new Data(source, dest), bfinal, btype;
    do {
      bfinal = getbit(d);
      btype = read_bits(d, 2, 0);
      if (btype === 0) inflate_uncompressed(d);
      else if (btype === 1) inflate_block(d, sltree, sdtree);
      else if (btype === 2) { decode_trees(d, d.ltree, d.dtree); inflate_block(d, d.ltree, d.dtree); }
      else throw new Error('inflate: tipo de bloque no válido');
    } while (!bfinal);
    return d.destLen < d.dest.length ? d.dest.subarray(0, d.destLen) : d.dest;
  }
  build_fixed_trees(sltree, sdtree);
  build_bits_base(length_bits, length_base, 4, 3);
  build_bits_base(dist_bits, dist_base, 2, 1);
  length_bits[28] = 0; length_base[28] = 258;

  function inflateRaw(comp, size, forceTinf) {
    if (!forceTinf && typeof require !== 'undefined') {
      try { return new Uint8Array(require('zlib').inflateRawSync(Buffer.from(comp))); } catch (e) { /* fallback tinf */ }
    }
    return tinfUncompress(comp, new Uint8Array(size));
  }

  // ---------- helpers de bytes / texto -------------------------------
  function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) return new Uint8Array(input);
    if (input && input.buffer instanceof ArrayBuffer) return new Uint8Array(input.buffer, input.byteOffset || 0, input.byteLength);
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(input)) return new Uint8Array(input);
    throw new Error('xlsx: entrada no reconocida (use ArrayBuffer/Uint8Array/Buffer)');
  }
  function u16(b, p) { return b[p] | (b[p + 1] << 8); }
  function u32(b, p) { return (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0; }

  var _dec = (typeof TextDecoder !== 'undefined') ? new TextDecoder('utf-8') : null;
  var _enc = (typeof TextEncoder !== 'undefined') ? new TextEncoder() : null;
  function bytesToStr(bytes, start, len) {
    var sub = (start !== undefined) ? bytes.subarray(start, start + len) : bytes;
    if (_dec) return _dec.decode(sub);
    var s = '';
    for (var i = 0; i < sub.length; i++) s += String.fromCharCode(sub[i]);
    try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
  }
  function strToBytes(str) {
    if (_enc) return _enc.encode(str);
    var utf8 = unescape(encodeURIComponent(str));
    var out = new Uint8Array(utf8.length);
    for (var i = 0; i < utf8.length; i++) out[i] = utf8.charCodeAt(i);
    return out;
  }

  // ---------- ZIP: descompresión --------------------------------------
  function unzip(bytes, forceTinf) {
    var files = {}, i;
    var eocd = -1;
    for (i = bytes.length - 22; i >= 0; i--) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('ZIP: no se encontró el EOCD');
    var count = u16(bytes, eocd + 10);
    var p = u32(bytes, eocd + 16);
    for (var n = 0; n < count; n++) {
      if (!(bytes[p] === 0x50 && bytes[p + 1] === 0x4b && bytes[p + 2] === 0x01 && bytes[p + 3] === 0x02)) break;
      var method = u16(bytes, p + 10);
      var compSize = u32(bytes, p + 20);
      var uncompSize = u32(bytes, p + 24);
      var nameLen = u16(bytes, p + 28);
      var extraLen = u16(bytes, p + 30);
      var commentLen = u16(bytes, p + 32);
      var localOffset = u32(bytes, p + 42);
      var name = bytesToStr(bytes, p + 46, nameLen);
      var lNameLen = u16(bytes, localOffset + 26);
      var lExtraLen = u16(bytes, localOffset + 28);
      var dataStart = localOffset + 30 + lNameLen + lExtraLen;
      var comp = bytes.subarray(dataStart, dataStart + compSize);
      var content;
      if (method === 0) content = comp.slice();
      else if (method === 8) content = inflateRaw(comp, uncompSize, forceTinf);
      else throw new Error('ZIP: método no soportado ' + method);
      files[name] = content;
      p += 46 + nameLen + extraLen + commentLen;
    }
    return files;
  }

  // ---------- XML ----------------------------------------------------
  function decodeXML(s) {
    return s
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(parseInt(d, 10)); })
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }
  function escapeXML(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function colIndex(ref) {
    var m = ref.match(/^([A-Z]+)/); if (!m) return 0;
    var s = m[1], n = 0;
    for (var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
    return n - 1;
  }
  function colName(n) {
    var s = ''; n = n + 1;
    while (n > 0) { var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }

  function parseShared(xml) {
    var arr = [], m, re = /<si>([\s\S]*?)<\/si>/g;
    while ((m = re.exec(xml))) {
      var t = '', tm, tre = /<t[^>]*>([\s\S]*?)<\/t>/g;
      while ((tm = tre.exec(m[1]))) t += decodeXML(tm[1]);
      arr.push(t);
    }
    return arr;
  }

  function parseSheet(xml, shared) {
    var rows = [], m, rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    while ((m = rowRe.exec(xml))) {
      var inner = m[1], cells = [], cm;
      var cellRe = /<c\s+([^>\/]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      while ((cm = cellRe.exec(inner))) {
        var attrs = cm[1], body = cm[2] || '';
        var refM = attrs.match(/r="([A-Z]+\d+)"/);
        var ci = refM ? colIndex(refM[1]) : cells.length;
        var tM = attrs.match(/t="([^"]+)"/);
        var t = tM ? tM[1] : null;
        var val = '', mm;
        if (t === 'inlineStr') { mm = body.match(/<t[^>]*>([\s\S]*?)<\/t>/); val = mm ? decodeXML(mm[1]) : ''; }
        else if (t === 's') { mm = body.match(/<v>([\s\S]*?)<\/v>/); val = mm ? (shared[parseInt(mm[1], 10)] || '') : ''; }
        else if (t === 'str') { mm = body.match(/<t[^>]*>([\s\S]*?)<\/t>/) || body.match(/<v>([\s\S]*?)<\/v>/); val = mm ? decodeXML(mm[1]) : ''; }
        else { mm = body.match(/<v>([\s\S]*?)<\/v>/); val = mm ? decodeXML(mm[1]) : ''; }
        cells[ci] = val;
      }
      for (var k = 0; k < cells.length; k++) if (cells[k] === undefined) cells[k] = '';
      rows.push(cells);
    }
    return rows;
  }

  function parseWorkbook(xml) {
    var sheets = [], m, re = /<sheet\b([^>]*?)\/?>/g;
    while ((m = re.exec(xml))) {
      var a = m[1];
      var name = (a.match(/name="([^"]*)"/) || [])[1];
      var rid = (a.match(/r:id="([^"]*)"/) || [])[1];
      if (name) sheets.push({ name: decodeXML(name), rid: rid });
    }
    return sheets;
  }
  function parseRels(xml) {
    var map = {}, m, re = /<Relationship\b([^>]*?)\/?>/g;
    while ((m = re.exec(xml))) {
      var a = m[1];
      var id = (a.match(/Id="([^"]*)"/) || [])[1];
      var tgt = (a.match(/Target="([^"]*)"/) || [])[1];
      if (id) map[id] = tgt;
    }
    return map;
  }

  function parse(input, opts) {
    opts = opts || {};
    var bytes = toBytes(input);
    var files = unzip(bytes, opts.forceTinf);
    var sharedXml = files['xl/sharedStrings.xml'] ? bytesToStr(files['xl/sharedStrings.xml']) : '';
    var shared = sharedXml ? parseShared(sharedXml) : [];
    var wbXml = files['xl/workbook.xml'] ? bytesToStr(files['xl/workbook.xml']) : '';
    var relsXml = files['xl/_rels/workbook.xml.rels'] ? bytesToStr(files['xl/_rels/workbook.xml.rels']) : '';
    var wbSheets = parseWorkbook(wbXml);
    var rels = parseRels(relsXml);
    var out = { sheets: {}, order: [] };
    for (var i = 0; i < wbSheets.length; i++) {
      var sh = wbSheets[i];
      var target = rels[sh.rid];
      var path;
      if (target) { path = target.charAt(0) === '/' ? target.slice(1) : 'xl/' + target.replace(/^\.\//, ''); }
      else { path = 'xl/worksheets/sheet' + (i + 1) + '.xml'; }
      var sx = files[path] ? bytesToStr(files[path]) : '';
      out.sheets[sh.name] = { rows: sx ? parseSheet(sx, shared) : [] };
      out.order.push(sh.name);
    }
    return out;
  }

  // ---------- ZIP: escritura (stored) + CRC32 ------------------------
  var crcTable = null;
  function makeCrc() {
    crcTable = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[n] = c >>> 0;
    }
  }
  function crc32(bytes) {
    if (!crcTable) makeCrc();
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function zipStore(entries) {
    var chunks = [], central = [], offset = 0, i;
    for (i = 0; i < entries.length; i++) {
      var e = entries[i];
      var nameBytes = strToBytes(e.name);
      var crc = crc32(e.data);
      var size = e.data.length;
      var h = new Uint8Array(30 + nameBytes.length);
      var dv = new DataView(h.buffer);
      dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0, true);
      dv.setUint16(8, 0, true); dv.setUint16(10, 0, true); dv.setUint16(12, 0x21, true);
      dv.setUint32(14, crc, true); dv.setUint32(18, size, true); dv.setUint32(22, size, true);
      dv.setUint16(26, nameBytes.length, true); dv.setUint16(28, 0, true);
      h.set(nameBytes, 30);
      chunks.push(h); chunks.push(e.data);
      var ch = new Uint8Array(46 + nameBytes.length);
      var cdv = new DataView(ch.buffer);
      cdv.setUint32(0, 0x02014b50, true); cdv.setUint16(4, 20, true); cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0, true); cdv.setUint16(10, 0, true); cdv.setUint16(12, 0, true); cdv.setUint16(14, 0x21, true);
      cdv.setUint32(16, crc, true); cdv.setUint32(20, size, true); cdv.setUint32(24, size, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      central.push(ch);
      offset += h.length + e.data.length;
    }
    var centralStart = offset, centralSize = 0;
    for (i = 0; i < central.length; i++) { chunks.push(central[i]); centralSize += central[i].length; }
    var eocd = new Uint8Array(22), edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(8, entries.length, true); edv.setUint16(10, entries.length, true);
    edv.setUint32(12, centralSize, true); edv.setUint32(16, centralStart, true);
    chunks.push(eocd);
    var total = 0;
    for (i = 0; i < chunks.length; i++) total += chunks[i].length;
    var out = new Uint8Array(total), pos = 0;
    for (i = 0; i < chunks.length; i++) { out.set(chunks[i], pos); pos += chunks[i].length; }
    return out;
  }

  function buildSheetXml(s) {
    var rows = s.rows || [];
    var out = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
    for (var r = 0; r < rows.length; r++) {
      var rn = r + 1, row = rows[r] || [];
      out += '<row r="' + rn + '">';
      for (var c = 0; c < row.length; c++) {
        var val = row[c];
        if (val === null || val === undefined || val === '') continue;
        out += '<c r="' + colName(c) + rn + '" t="inlineStr"><is><t xml:space="preserve">' + escapeXML(String(val)) + '</t></is></c>';
      }
      out += '</row>';
    }
    return out + '</sheetData></worksheet>';
  }

  function build(sheets) {
    var entries = [], wbSheets = [], wsRels = [], overrides = [], i;
    for (i = 0; i < sheets.length; i++) {
      var s = sheets[i], idx = i + 1;
      entries.push({ name: 'xl/worksheets/sheet' + idx + '.xml', data: strToBytes(buildSheetXml(s)) });
      wbSheets.push('<sheet name="' + escapeXML(s.name) + '" sheetId="' + idx + '" state="' + (s.hidden ? 'hidden' : 'visible') + '" r:id="rId' + idx + '"/>');
      wsRels.push('<Relationship Id="rId' + idx + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + idx + '.xml"/>');
      overrides.push('<Override PartName="/xl/worksheets/sheet' + idx + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>');
    }
    var contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      overrides.join('') + '</Types>';
    var rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
    var workbook = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' + wbSheets.join('') + '</sheets></workbook>';
    var wbRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + wsRels.join('') + '</Relationships>';
    entries.unshift({ name: 'xl/_rels/workbook.xml.rels', data: strToBytes(wbRels) });
    entries.unshift({ name: 'xl/workbook.xml', data: strToBytes(workbook) });
    entries.unshift({ name: '_rels/.rels', data: strToBytes(rootRels) });
    entries.unshift({ name: '[Content_Types].xml', data: strToBytes(contentTypes) });
    return zipStore(entries);
  }

  return { parse: parse, build: build, _tinfUncompress: tinfUncompress, _crc32: crc32 };
});
