import { createRequire } from 'node:module'
import { projectIntakeStudy } from '../src/project/project_intake.js'

// Exercise the actual standalone bundle through the compiled study contract.
const scripts = import.meta.url.endsWith('.ts') ? '../scripts' : '../../scripts'
const register = createRequire(import.meta.url)(scripts + '/project-intake/desk.test.cjs')
register(projectIntakeStudy)
