// Local host maintenance. No provider call, task settlement or desktop input.
import {ensureWorkspaceLayout} from '../src/workspace.js';
import {sweepImageEvidence,readImageEvidenceCapacity} from '../src/evidence/image_retention.js';
const mode=process.argv[2];
if(!['--dry-run','--apply'].includes(mode!)||process.argv.length!==3)throw Error('Usage: maintain_image_evidence --dry-run|--apply; select the existing host workspace using OPERATOR_WORKSPACE_ROOT.');
if(!process.env.OPERATOR_WORKSPACE_ROOT)throw Error('Explicit host workspace required');
const layout=ensureWorkspaceLayout();
const before=readImageEvidenceCapacity(layout.evidence),cleanup=sweepImageEvidence(layout.root,layout.evidence,{dryRun:mode==='--dry-run'});
console.log(JSON.stringify({at:new Date().toISOString(),workspace:layout.root,mode,before,cleanup,after:readImageEvidenceCapacity(layout.evidence),task_state_changed:false},null,2));
