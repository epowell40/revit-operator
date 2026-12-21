'use strict'
// Metadata samples for the browser reader only. These are not Revit models.
const fs = require('node:fs')
const path = require('node:path')
const fixture = require('../../apps/operator-backend/scripts/project-intake/synthetic-fixture.cjs')
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'intake-demo-'))
for (const year of [2024, 2025, 2026]) {
  fs.writeFileSync(path.join(dir, 'Synthetic-' + year + '.rvt'), fixture('Format: ' + year), { flag: 'wx' })
}
console.log(dir)
