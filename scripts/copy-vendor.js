const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const vendorDir = path.join(root, 'src', 'vendor');

const copies = [
  ['node_modules/jspdf/dist/jspdf.umd.min.js', 'jspdf.umd.min.js'],
  ['node_modules/chart.js/dist/chart.umd.min.js', 'chart.umd.min.js'],
  ['node_modules/jspdf-autotable/dist/jspdf.plugin.autotable.js', 'jspdf.plugin.autotable.js'],
  ['node_modules/jsbarcode/dist/JsBarcode.all.min.js', 'jsbarcode.all.min.js'],
];

fs.mkdirSync(vendorDir, { recursive: true });

for (const [src, dest] of copies) {
  const from = path.join(root, src);
  const to = path.join(vendorDir, dest);
  if (!fs.existsSync(from)) {
    console.error(`Missing dependency file: ${src}`);
    process.exit(1);
  }
  fs.copyFileSync(from, to);
  console.log(`Copied ${dest}`);
}
