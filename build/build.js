/**
 * SIGEM · Herramienta de build (§14.3).
 *
 * Empaqueta el shell `index.html` y todos los módulos de `src/` en un ÚNICO
 * archivo HTML autocontenido (`dist/sigem.html`) que corre desde `file://`,
 * sin red ni dependencias. El proceso es DETERMINISTA y REPRODUCIBLE: no inyecta
 * fechas ni datos variables; el contenido depende sólo de los archivos de
 * entrada, por lo que el hash del resultado es estable.
 *
 * Uso:  node build/build.js   [--out dist/sigem.html]
 */
'use strict';
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');

var ROOT = path.join(__dirname, '..');

function leer(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

function build(outRel) {
  var html = leer('index.html');

  // Reemplaza el bloque de <script src="src/..."></script> por el contenido inline.
  var re = /<!-- SIGEM:MODULES -->[\s\S]*?<!-- \/SIGEM:MODULES -->/;
  var bloque = html.match(re);
  if (!bloque) throw new Error('No se encontró el bloque SIGEM:MODULES en index.html');

  var scriptRe = /<script src="([^"]+)"><\/script>/g;
  var m, srcs = [];
  while ((m = scriptRe.exec(bloque[0]))) srcs.push(m[1]);
  if (!srcs.length) throw new Error('No se encontraron módulos para inlinar');

  var inlined = srcs.map(function (rel) {
    var code = leer(rel);
    // Aísla cada módulo y evita que el cierre </script> del código rompa el HTML.
    code = code.replace(/<\/script>/gi, '<\\/script>');
    return '<script data-module="' + rel + '">\n' + code + '\n</script>';
  }).join('\n');

  var out = html.replace(re, '<!-- módulos SIGEM (inline, build reproducible) -->\n' + inlined);

  var outAbs = path.join(ROOT, outRel);
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  fs.writeFileSync(outAbs, out, 'utf8');

  var hash = crypto.createHash('sha256').update(out).digest('hex').slice(0, 16);
  return { out: outRel, bytes: Buffer.byteLength(out, 'utf8'), modulos: srcs.length, sha256: hash };
}

function main() {
  var args = process.argv.slice(2);
  var outRel = 'dist/sigem.html';
  var i = args.indexOf('--out');
  if (i >= 0 && args[i + 1]) outRel = args[i + 1];
  var r = build(outRel);
  console.log('✓ build OK');
  console.log('  archivo : ' + r.out);
  console.log('  módulos : ' + r.modulos + ' inlinados');
  console.log('  tamaño  : ' + (r.bytes / 1024).toFixed(1) + ' KB');
  console.log('  sha256  : ' + r.sha256 + ' (reproducible)');
}

if (require.main === module) main();
module.exports = { build: build };
